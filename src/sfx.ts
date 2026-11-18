// Little sounds, made on the fly with Web Audio (no sound files to load). Browsers only allow audio after the player
// has touched or pressed something, so unlockAudio() is called from the first input. The mute choice is kept per
// browser; if storage is blocked the game simply starts with sound on.
export type Sound = 'pickup' | 'hiss' | 'jump' | 'land' | 'crate' | 'tick' | 'win' | 'coin' | 'quest';

const MUTE_KEY = 'cat-crates-muted';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = readMuted();

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  muted = m;
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.45, ctx.currentTime, 0.02);
  try {
    localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  } catch {
    // storage blocked: the choice lasts for this visit only
  }
}

export function unlockAudio(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.45;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  } catch {
    ctx = null; // no Web Audio here: the game plays silently
  }
}

/** One note: a quick attack, then a smooth fade. Optionally slides in pitch. */
function tone(freq: number, at: number, dur: number, type: OscillatorType, vol: number, slideTo?: number): void {
  if (!ctx || !master) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(env).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** A burst of filtered noise (the hiss and the landing thump). */
function noise(at: number, dur: number, vol: number, filter: BiquadFilterType, freq: number): void {
  if (!ctx || !master || !noiseBuf) return;
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(env).connect(master);
  src.start(t);
  src.stop(t + dur + 0.02);
}

export function sfx(name: Sound): void {
  if (!ctx || muted) return;
  switch (name) {
    case 'pickup':
      tone(880, 0, 0.09, 'sine', 0.35);
      tone(1320, 0.07, 0.16, 'sine', 0.3);
      break;
    case 'hiss':
      noise(0, 0.38, 0.22, 'highpass', 3200);
      tone(220, 0, 0.18, 'sawtooth', 0.05, 140);
      break;
    case 'jump':
      tone(320, 0, 0.16, 'sine', 0.25, 720);
      break;
    case 'land':
      noise(0, 0.1, 0.18, 'lowpass', 500);
      tone(150, 0, 0.1, 'sine', 0.2, 70);
      break;
    case 'crate':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.18, 'triangle', 0.25));
      break;
    case 'tick':
      tone(1900, 0, 0.025, 'square', 0.05);
      break;
    case 'win':
      [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.09, 0.3, 'triangle', 0.25));
      [523, 659, 784].forEach((f) => tone(f, 0.38, 0.6, 'sine', 0.15));
      break;
    case 'coin':
      tone(1568, 0, 0.07, 'square', 0.08);
      tone(2093, 0.06, 0.2, 'square', 0.08);
      break;
    case 'quest':
      [523, 659, 784].forEach((f, i) => tone(f, i * 0.05, 0.55, 'sine', 0.2));
      tone(1047, 0.18, 0.5, 'triangle', 0.15);
      break;
  }
}
