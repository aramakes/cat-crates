import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { analyzePngFrame, assertNonBlankPng } from './png.ts';

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  return out; // CRC is not validated by the decoder
}

function makePng(
  width: number,
  height: number,
  colorType: number,
  pixels: (x: number, y: number) => number[],
  filterType = 0,
  interlace = 0,
): Buffer {
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const stride = width * channels;
  const raw = Buffer.alloc(height * (1 + stride));
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = pixels(x, y);
      for (let c = 0; c < channels; c++) cur[x * channels + c] = px[c] ?? 0;
    }
    const rowStart = y * (1 + stride);
    raw[rowStart] = filterType;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = y > 0 ? prev[i] : 0;
      const c = i >= channels && y > 0 ? prev[i - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      if (filterType === 0) raw[rowStart + 1 + i] = cur[i];
      else if (filterType === 1) raw[rowStart + 1 + i] = (cur[i] - a) & 0xff;
      else if (filterType === 2) raw[rowStart + 1 + i] = (cur[i] - b) & 0xff;
      else if (filterType === 3) raw[rowStart + 1 + i] = (cur[i] - ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) raw[rowStart + 1 + i] = (cur[i] - paeth) & 0xff;
    }
    prev.set(cur);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('PNG blank-frame analysis', () => {
  it('flags solid RGB and fully transparent RGBA frames as blank', () => {
    const solid = makePng(16, 16, 2, () => [29, 22, 48]);
    expect(analyzePngFrame(solid)).toEqual({
      width: 16,
      height: 16,
      hasVariance: false,
      hasCenterVariance: false,
      blank: true,
    });
    expect(() => assertNonBlankPng(solid, 'frame 1/10')).toThrow(/blank frame/i);

    // Different RGB values with alpha=0 are still visually blank.
    const transparent = makePng(16, 16, 6, (x, y) => [x * 10, y * 10, 128, 0]);
    expect(analyzePngFrame(transparent).blank).toBe(true);
  });

  it('flags frames with only corner HUD pixels over a blank center canvas', () => {
    const hudOnly = makePng(32, 32, 6, (x, y) => (y < 4 && x < 10 ? [255, 244, 224, 255] : [29, 22, 48, 255]));
    expect(analyzePngFrame(hudOnly)).toEqual({
      width: 32,
      height: 32,
      hasVariance: true,
      hasCenterVariance: false,
      blank: true,
    });
  });

  it('accepts rendered frames across all five PNG filter types', () => {
    for (const filterType of [0, 1, 2, 3, 4]) {
      const png = makePng(
        24,
        24,
        6,
        (x, y) => [Math.min(255, x * 10), Math.min(255, y * 10), 120, 255],
        filterType,
      );
      expect(assertNonBlankPng(png, `filter-${filterType}`)).toEqual({
        width: 24,
        height: 24,
        hasVariance: true,
        hasCenterVariance: true,
        blank: false,
      });
    }
  });

  it('rejects invalid signatures and unsupported PNG formats', () => {
    expect(() => analyzePngFrame(Buffer.from('not a png'))).toThrow(/Invalid PNG signature/);
    const interlaced = makePng(8, 8, 2, () => [0, 0, 0], 0, 1);
    expect(() => analyzePngFrame(interlaced)).toThrow(/interlace/i);
    const indexed = makePng(8, 8, 3, () => [0]);
    expect(() => analyzePngFrame(indexed)).toThrow(/color type/i);
  });
});
