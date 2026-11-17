// The page: draws the town on a canvas, reads the keys or the on-screen pad, runs the prize wheel, and writes
// coins and unlocked prizes to the shared player profile (the same one the ARA Games hub reads).
import content from '../content/cat.json';
import { contentErrors, type Content } from '../schemas/content.ts';
import { credit, unlock } from '../schemas/profile.ts';
import { getPlayer, putPlayer, recordPlay } from '../kit/profile.ts';
import { goalCount, HAPPY_BONUS, moodLabel, MAX_MOOD, newGame, questById, step, tick, type Dir, type Ev, type Game } from './game.ts';
import { pickPrize, wheelGradient, wheelRotation } from './wheel.ts';

const GAME_ID = 'cat_crates';
const MOVE_MS = 150; // one step per this long while a direction is held
const SPIN_MS = 4200;
const SPIN_TURNS = 5;

const c = content as Content;
const problems = contentErrors(c);
if (problems.length) throw new Error(`cat content is invalid:\n${problems.join('\n')}`);

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('map');
const ctx = canvas.getContext('2d')!;
const coinsEl = el('coins');
const moodEl = el('mood');
const questsEl = el('quests');
const toastEl = el('toast');
const modal = el('wheel-modal');
const wheelEl = el('wheel');
const labelsEl = el('labels');
const resultEl = el('result');
const claimBtn = el<HTMLButtonElement>('claim');

const EMOJI: Record<string, string> = { c: '🎁', w: '☀️' };
for (const it of c.items) EMOJI[it.glyph] = it.emoji;

let game: Game = newGame(c);
let coins = 0;
let heldDir: Dir | null = null;
let lastMove = 0;
let wheelTurn = 0; // the wheel's total rotation so far, in degrees
let pendingPrize = -1;

const now = () => Date.now();
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// --- profile ---------------------------------------------------------------------------------------------------

async function award(amount: number, unlockId?: string): Promise<void> {
  const p = await getPlayer();
  let next = credit(p, amount);
  if (unlockId) next = unlock(next, GAME_ID, [unlockId], new Date().toISOString());
  await putPlayer(next);
  coins = next.coins;
  hud();
}

// --- the town -------------------------------------------------------------------------------------------------

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  canvas.style.width = `${innerWidth}px`;
  canvas.style.height = `${innerHeight}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function layout(): { t: number; ox: number; oy: number } {
  const top = 72;
  const bottom = matchMedia('(pointer: coarse)').matches ? 190 : 16;
  const availW = innerWidth - 16;
  const availH = innerHeight - top - bottom;
  const t = Math.max(8, Math.floor(Math.min(availW / game.w, availH / game.h)));
  return { t, ox: (innerWidth - t * game.w) / 2, oy: top + (availH - t * game.h) / 2 };
}

function draw(): void {
  const { t, ox, oy } = layout();
  ctx.fillStyle = '#1d1630';
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.floor(t * 0.72)}px "Segoe UI Emoji", "Apple Color Emoji", system-ui, sans-serif`;
  for (let y = 0; y < game.h; y++) {
    for (let x = 0; x < game.w; x++) {
      const ch = game.tiles[y][x];
      const px = ox + x * t;
      const py = oy + y * t;
      if (ch === '#') {
        ctx.fillStyle = '#6b5b73';
      } else if (ch === '=') {
        ctx.fillStyle = '#e9d7a7';
      } else if (ch === 'w') {
        ctx.fillStyle = '#bfe9ff';
      } else {
        ctx.fillStyle = (x + y) % 2 ? '#8fd17a' : '#84c86e';
      }
      ctx.fillRect(px, py, t, t);
      if (ch === 'w') {
        ctx.strokeStyle = '#3f2a18';
        ctx.lineWidth = Math.max(1, t / 14);
        ctx.strokeRect(px + t * 0.12, py + t * 0.12, t * 0.76, t * 0.76);
      }
      const emoji = ch === '.' || ch === '=' || ch === '#' ? '' : EMOJI[ch];
      if (emoji) ctx.fillText(emoji, px + t / 2, py + t / 2 + t * 0.04);
    }
  }
  const cx = ox + game.cat.x * t + t / 2;
  const cy = oy + game.cat.y * t + t / 2;
  ctx.save();
  ctx.translate(cx, cy);
  if (game.facing === 'left') ctx.scale(-1, 1);
  ctx.fillText('🐱', 0, t * 0.04);
  ctx.restore();
}

// --- HUD ------------------------------------------------------------------------------------------------------

function hud(): void {
  coinsEl.textContent = `${coins} coins`;
  moodEl.textContent = `${'❤️'.repeat(game.mood)}${'🤍'.repeat(MAX_MOOD - game.mood)} ${moodLabel(game.mood)}`;
  questsEl.innerHTML = game.active
    .map((a) => {
      const q = questById(game, a.id)!;
      const n = goalCount(q.goal);
      const progress = q.goal.type === 'collect' ? ` (${Math.min(a.progress, n)}/${n})` : '';
      return `<li>${escapeHtml(q.text)}${progress} <b>+${q.reward}${game.mood >= 4 ? ` → ${q.reward * HAPPY_BONUS}` : ''}</b></li>`;
    })
    .join('');
}

let toastTimer = 0;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// --- events from the rules ---------------------------------------------------------------------------------------

function handle(evs: Ev[]): void {
  for (const e of evs) {
    if (e.kind === 'crate') openCrate();
    else if (e.kind === 'quest') {
      toast(`Quest done! +${e.coins} coins`);
      void award(e.coins);
    } else if (e.kind === 'purr' || e.kind === 'hiss') toast(e.text);
  }
  hud();
}

// --- the prize wheel ---------------------------------------------------------------------------------------------

function buildWheel(): void {
  wheelEl.style.background = wheelGradient(c.prizes.map((p) => p.color));
  const n = c.prizes.length;
  labelsEl.innerHTML = c.prizes
    .map((p, i) => `<div class="seg-label" style="transform: rotate(${((i + 0.5) * 360) / n}deg)"><span>${p.emoji}<br>${escapeHtml(p.name)}</span></div>`)
    .join('');
}

function openCrate(): void {
  game.busy = true;
  const n = c.prizes.length;
  pendingPrize = pickPrize(c.prizes, Math.random());
  const offset = Math.random() * 0.7 - 0.35; // stop somewhere inside the segment, not always the middle
  // Turn forward from where the wheel is now, to the winning segment, after SPIN_TURNS full turns.
  const target = wheelRotation(pendingPrize, n, 0, offset);
  const delta = (((target - wheelTurn) % 360) + 360) % 360;
  wheelTurn = wheelTurn + SPIN_TURNS * 360 + delta;
  resultEl.textContent = '';
  claimBtn.hidden = true;
  modal.hidden = false;
  wheelEl.style.transition = 'none';
  wheelEl.style.transform = `rotate(${wheelTurn - SPIN_TURNS * 360 - delta}deg)`;
  void wheelEl.offsetWidth; // apply the start position before the spin transition
  wheelEl.style.transition = `transform ${SPIN_MS}ms cubic-bezier(.17,.67,.2,1)`;
  wheelEl.style.transform = `rotate(${wheelTurn}deg)`;
  window.setTimeout(() => {
    const prize = c.prizes[pendingPrize];
    resultEl.textContent = `You won ${prize.emoji} ${prize.name}!`;
    claimBtn.hidden = false;
  }, SPIN_MS + 150);
}

claimBtn.addEventListener('click', () => {
  const prize = c.prizes[pendingPrize];
  modal.hidden = true;
  game.busy = false;
  void award(prize.coins, prize.id);
  toast(`${prize.emoji} ${prize.name}!`);
});

// --- controls ---------------------------------------------------------------------------------------------------

const KEYS: Record<string, Dir> = {
  ArrowUp: 'up', w: 'up', W: 'up',
  ArrowDown: 'down', s: 'down', S: 'down',
  ArrowLeft: 'left', a: 'left', A: 'left',
  ArrowRight: 'right', d: 'right', D: 'right',
};

addEventListener('keydown', (e) => {
  const dir = KEYS[e.key];
  if (!dir) return;
  e.preventDefault();
  heldDir = dir;
});
addEventListener('keyup', (e) => {
  if (KEYS[e.key] && KEYS[e.key] === heldDir) heldDir = null;
});

document.querySelectorAll<HTMLElement>('[data-dir]').forEach((btn) => {
  const dir = btn.dataset.dir as Dir;
  const release = () => {
    if (heldDir === dir) heldDir = null;
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    heldDir = dir;
  });
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointerleave', release);
  btn.addEventListener('pointercancel', release);
});

addEventListener('resize', resize);

// --- loop ------------------------------------------------------------------------------------------------------

function frame(t: number): void {
  if (heldDir && !game.busy && t - lastMove >= MOVE_MS) {
    lastMove = t;
    handle(step(game, heldDir, now()));
  }
  tick(game, now());
  draw();
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  // One play per visit, counted in the shared profile.
  const p = await recordPlay(GAME_ID);
  coins = p.coins;
  resize();
  buildWheel();
  hud();
  requestAnimationFrame(frame);
}

void boot();
