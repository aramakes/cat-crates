// Minimal zero-dependency PNG decoder and blank-frame detector for trailer capture verification.
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type FrameAnalysis = {
  width: number;
  height: number;
  hasVariance: boolean;
  hasCenterVariance: boolean;
  blank: boolean;
};

type PngHeader = {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  compression: number;
  filter: number;
  interlace: number;
};

function channelsForColorType(colorType: number): number {
  if (colorType === 0) return 1; // grayscale
  if (colorType === 2) return 3; // RGB
  if (colorType === 4) return 2; // grayscale + alpha
  if (colorType === 6) return 4; // RGBA
  throw new Error(`Unsupported PNG color type ${colorType}: expected 0, 2, 4, or 6`);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function pixelsDiffer(row: Uint8Array, offset: number, ref: Uint8Array, channels: number, tolerance: number): boolean {
  const hasAlpha = channels === 2 || channels === 4;
  if (hasAlpha) {
    const a1 = row[offset + channels - 1];
    const a2 = ref[channels - 1];
    if (a1 <= tolerance && a2 <= tolerance) return false;
    if (Math.abs(a1 - a2) > tolerance) return true;
  }
  const colorChannels = hasAlpha ? channels - 1 : channels;
  for (let i = 0; i < colorChannels; i++) {
    if (Math.abs(row[offset + i] - ref[i]) > tolerance) return true;
  }
  return false;
}

function parsePngChunks(buf: Buffer): { header: PngHeader; idat: Buffer[] } {
  if (buf.length < PNG_SIGNATURE.length || !buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  let header: PngHeader | null = null;
  const idat: Buffer[] = [];
  let offset = PNG_SIGNATURE.length;

  while (offset < buf.length) {
    if (offset + 8 > buf.length) throw new Error('Truncated PNG chunk header');
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) throw new Error(`Truncated PNG chunk "${type}"`);

    if (type === 'IHDR') {
      if (length !== 13) throw new Error(`Invalid IHDR length ${length}`);
      header = {
        width: buf.readUInt32BE(dataStart),
        height: buf.readUInt32BE(dataStart + 4),
        bitDepth: buf[dataStart + 8],
        colorType: buf[dataStart + 9],
        compression: buf[dataStart + 10],
        filter: buf[dataStart + 11],
        interlace: buf[dataStart + 12],
      };
    } else if (type === 'IDAT') {
      idat.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!header) throw new Error('PNG missing IHDR chunk');
  if (header.width <= 0 || header.height <= 0) throw new Error(`Invalid PNG dimensions ${header.width}x${header.height}`);
  if (header.bitDepth !== 8) throw new Error(`Unsupported PNG bit depth ${header.bitDepth}: expected 8`);
  if (header.compression !== 0 || header.filter !== 0) throw new Error('Unsupported PNG compression or filter method');
  if (header.interlace !== 0) throw new Error(`Unsupported PNG interlace method ${header.interlace}: expected 0`);
  if (!idat.length) throw new Error('PNG missing IDAT chunk');
  return { header, idat };
}

/**
 * Decode an 8-bit non-interlaced PNG buffer and check whether both the full frame and its center 50%
 * region contain non-uniform pixels (catching solid/transparent frames and HUD-over-blank-canvas frames).
 */
export function analyzePngFrame(buf: Buffer, tolerance = 2): FrameAnalysis {
  const { header, idat } = parsePngChunks(buf);
  const channels = channelsForColorType(header.colorType);
  const { width, height } = header;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const expectedLength = height * (1 + stride);
  if (raw.length < expectedLength) {
    throw new Error(`Truncated PNG image data: got ${raw.length} bytes, expected ${expectedLength}`);
  }

  const xStart = Math.floor(width * 0.25);
  const xEnd = Math.max(xStart + 1, Math.ceil(width * 0.75));
  const yStart = Math.floor(height * 0.25);
  const yEnd = Math.max(yStart + 1, Math.ceil(height * 0.75));

  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  let cornerRef: Uint8Array | null = null;
  let centerRef: Uint8Array | null = null;
  let hasVariance = false;
  let hasCenterVariance = false;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filterType = raw[rowStart];
    const src = rowStart + 1;

    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = y > 0 ? prev[i] : 0;
      const c = i >= channels && y > 0 ? prev[i - channels] : 0;
      const byte = raw[src + i];
      if (filterType === 0) cur[i] = byte;
      else if (filterType === 1) cur[i] = (byte + a) & 0xff;
      else if (filterType === 2) cur[i] = (byte + b) & 0xff;
      else if (filterType === 3) cur[i] = (byte + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) cur[i] = (byte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter type ${filterType}`);
    }

    if (!cornerRef) cornerRef = cur.slice(0, channels);
    if (!hasVariance) {
      for (let x = 0; x < width; x++) {
        if (pixelsDiffer(cur, x * channels, cornerRef, channels, tolerance)) {
          hasVariance = true;
          break;
        }
      }
    }

    if (y >= yStart && y < yEnd && !hasCenterVariance) {
      if (!centerRef) centerRef = cur.slice(xStart * channels, xStart * channels + channels);
      for (let x = xStart; x < xEnd; x++) {
        if (pixelsDiffer(cur, x * channels, centerRef, channels, tolerance)) {
          hasCenterVariance = true;
          break;
        }
      }
    }

    if (hasVariance && hasCenterVariance) break;
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }

  return {
    width,
    height,
    hasVariance,
    hasCenterVariance,
    blank: !hasVariance || !hasCenterVariance,
  };
}

export function assertNonBlankPng(buf: Buffer, label: string, tolerance = 2): FrameAnalysis {
  const analysis = analyzePngFrame(buf, tolerance);
  if (analysis.blank) {
    throw new Error(
      `Captured blank frame (${label}): ${analysis.width}x${analysis.height} PNG is uniform (hasVariance=${analysis.hasVariance}, hasCenterVariance=${analysis.hasCenterVariance})`,
    );
  }
  return analysis;
}
