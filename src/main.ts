// The page: runs the 3D town and the physics, reads the keys or the touch stick, plays the sounds, runs the prize
// wheel, and writes coins and unlocked prizes to the shared player profile (the same one the ARA Games hub reads).
import content from '../content/cat.json';
import { contentErrors, STRUCTURE, type Content } from '../schemas/content.ts';
import { credit, unlock } from '../schemas/profile.ts';
import { getPlayer, putPlayer, recordPlay } from '../kit/profile.ts';
import { goalCount, guide, HAPPY_BONUS, HAPPY_MOOD, moodLabel, MAX_MOOD, newGame, questById, tick, touch, type Ev, type Game, type Guide, type Vec2 } from './game.ts';
import { firstPerson as steerFirstPerson, keyVector, stickVector, type Dir } from './input.ts';
import { buildPhysics, drive, isGrounded, stepPhysics, syncRolling, type Physics } from './physics.ts';
import { Stage } from './scene.ts';
import { isMuted, setMuted, sfx, unlockAudio } from './sfx.ts';
import { pickPrize, wheelGradient, wheelRotation } from './wheel.ts';
import { advanceDemo, DEMO_DT, MAX_FRAME_DT, newDemo, type DemoState } from './demo.ts';

const GAME_ID = 'cat_crates';
const SPIN_MS = 4200;
const SPIN_TURNS = 5;
const GUIDE_MS = 120; // how often the quest guide re-plans its route
const HINT_MS = 9000; // the controls hint fades after this long, or once she has walked a bit
const MIN_AIR_S = 0.15; // shorter hops than this do not count as a landing (no thump, no dust)
const CRATE_REVEAL_MS = 700; // confetti time before the prize wheel opens
const TURN_RATE = 2.4; // radians per second when she turns in first person (a full turn in about 2.6 s)

const c = content as Content;
const problems = contentErrors(c);
if (problems.length) throw new Error(`cat content is invalid:\n${problems.join('\n')}`);

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const coinsEl = el('coins');
const moodEl = el('mood');
const muteBtn = el<HTMLButtonElement>('mute');
const questsEl = el('quests');
const toastEl = el('toast');
const hintEl = el('hint');
const modal = el('wheel-modal');
const wheelEl = el('wheel');
const labelsEl = el('labels');
const resultEl = el('result');
const claimBtn = el<HTMLButtonElement>('claim');
const stickEl = el('stick');
const knobEl = el('knob');
const jumpBtn = el<HTMLButtonElement>('jump');
const viewBtn = el<HTMLButtonElement>('view');

let game: Game;
let physics: Physics;
let stage: Stage;
let coins = 0;
// The view: third person (behind and above, the default) or first person (her eyes). In first person the walk keys
// turn and walk her, and heading is the way she faces (pi is north, up the screen).
// ?view=first starts in first person (a link can share the view).
let inFirstPerson = new URLSearchParams(location.search).get('view') === 'first';
// ?demo=1 runs the auto-trailer demo director instead of reading input: the cat walks a scripted route
// through the quest guide, so a headless capture gets the same frames every time. Read-only: no profile writes.
const demoMode = new URLSearchParams(location.search).get('demo') === '1';
type DemoStatus = {
  finished: boolean;
  time: number;
  beatIndex: number;
  beatCount: number;
};
type DemoWindow = Window & { __catCratesDemo?: DemoStatus };
let demo: DemoState | null = null;
let demoAccumulator = 0;
let demoStarted = false;
let heading = Math.PI;
const heldDirs = new Set<Dir>();
let stickMove: Vec2 = { x: 0, z: 0 };
let stickPointer: number | null = null;
let jumpQueued = false;
let lastFrame = performance.now();
let airTime = 0;
let hint: Guide | null = null;
let lastGuide = -Infinity;
let walked = 0;
let wheelTurn = 0; // the wheel's total rotation so far, in degrees
let pendingPrize = -1;
let spinning = false;
let lastSegment = -1;

const now = () => Date.now();
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// --- profile ---------------------------------------------------------------------------------------------------

async function award(amount: number, unlockId?: string): Promise<void> {
  if (demoMode) {
    // Keep ?demo=1 strictly read-only: show earned coins on the HUD without touching the player profile.
    coins += Math.max(0, Math.round(amount));
    hud();
    bump(coinsEl);
    return;
  }
  const p = await getPlayer();
  let next = credit(p, amount);
  if (unlockId) next = unlock(next, GAME_ID, [unlockId], new Date().toISOString());
  await putPlayer(next);
  coins = next.coins;
  hud();
  bump(coinsEl);
}

// --- HUD ------------------------------------------------------------------------------------------------------

const QUEST_EMOJI = new Map<string, string>([...c.items.map((i) => [i.id, i.emoji] as [string, string]), [STRUCTURE.place, '☀️']]);

/** Redraw the coins, mood and quests. Called when something changed, not every frame. */
function hud(): void {
  coinsEl.textContent = `🪙 ${coins}`;
  moodEl.textContent = `${'❤️'.repeat(game.mood)}${'🤍'.repeat(MAX_MOOD - game.mood)} ${moodLabel(game.mood)}`;
  const happy = game.mood >= HAPPY_MOOD;
  questsEl.innerHTML = game.active
    .map((a) => {
      const q = questById(game, a.id)!;
      const n = goalCount(q.goal);
      const icon = QUEST_EMOJI.get(q.goal.type === 'collect' ? q.goal.item : q.goal.glyph) ?? '';
      const progress = q.goal.type === 'collect' ? ` (${Math.min(a.progress, n)}/${n})` : '';
      const reward = happy ? `<s>+${q.reward}</s> +${q.reward * HAPPY_BONUS}` : `+${q.reward}`;
      return `<li>${icon} ${escapeHtml(q.text)}${progress} <b>${reward}</b></li>`;
    })
    .join('');
}

function bump(node: HTMLElement): void {
  node.classList.remove('bump');
  void node.offsetWidth; // restart the animation
  node.classList.add('bump');
}

function syncMuteButton(): void {
  muteBtn.textContent = isMuted() ? '🔇' : '🔊';
}

let toastTimer = 0;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
}

function hideHint(): void {
  hintEl.classList.add('gone');
}

// --- events from the rules ---------------------------------------------------------------------------------------

function handle(evs: Ev[]): void {
  for (const e of evs) {
    if (e.kind === 'crate') {
      // The rules already froze the cat; let the confetti burst play before the wheel covers the town.
      sfx('crate');
      window.setTimeout(openCrate, CRATE_REVEAL_MS);
    } else if (e.kind === 'quest') {
      toast(`Quest done! +${e.coins} coins`);
      sfx('quest');
      void award(e.coins);
    } else if (e.kind === 'purr') {
      toast(e.text);
      sfx('pickup');
    } else if (e.kind === 'hiss') {
      toast(e.text);
      sfx('hiss');
    }
  }
  hud();
  bump(moodEl);
  lastGuide = -Infinity; // the targets may have changed: re-plan the route now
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
  spinning = true;
  lastSegment = -1;
  window.setTimeout(() => {
    spinning = false;
    const prize = c.prizes[pendingPrize];
    resultEl.textContent = `You won ${prize.emoji} ${prize.name}!`;
    claimBtn.hidden = false;
    claimBtn.focus();
    sfx('win');
  }, SPIN_MS + 150);
}

/** Click as each segment passes the pointer, read from the wheel's actual angle mid-spin. */
function wheelTicks(): void {
  const m = getComputedStyle(wheelEl).transform;
  if (!m || m === 'none') return;
  const [a, b] = m.slice(m.indexOf('(') + 1, -1).split(',').map(Number);
  const angle = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const segment = Math.floor(angle / (360 / c.prizes.length));
  if (segment !== lastSegment) {
    if (lastSegment !== -1) sfx('tick');
    lastSegment = segment;
  }
}

claimBtn.addEventListener('click', () => {
  const prize = c.prizes[pendingPrize];
  modal.hidden = true;
  game.busy = false;
  sfx('coin');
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

/** Switch between first person (her eyes) and third person (behind her). */
function toggleView(): void {
  inFirstPerson = !inFirstPerson;
  stage?.setFirstPerson(inFirstPerson);
  viewBtn.textContent = inFirstPerson ? '🎥 Third person' : '👁 First person';
  viewBtn.setAttribute('aria-label', inFirstPerson ? 'Switch to third person (V)' : 'Switch to first person (V)');
}
viewBtn.addEventListener('click', () => {
  unlockAudio();
  toggleView();
});

addEventListener('keydown', (e) => {
  unlockAudio();
  if (e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) jumpQueued = true;
    return;
  }
  if ((e.key === 'v' || e.key === 'V') && !e.repeat) {
    toggleView();
    return;
  }
  if ((e.key === 'Enter' || e.key === 'Escape') && !claimBtn.hidden && !modal.hidden) {
    claimBtn.click();
    return;
  }
  const dir = KEYS[e.key];
  if (!dir) return;
  e.preventDefault();
  heldDirs.add(dir);
});
addEventListener('keyup', (e) => {
  const dir = KEYS[e.key];
  if (dir) heldDirs.delete(dir);
});
// A window that loses focus never hears the key go up; let go of everything so the cat does not walk off alone.
addEventListener('blur', () => heldDirs.clear());
addEventListener('pointerdown', unlockAudio);

function moveStick(e: PointerEvent): void {
  const r = stickEl.getBoundingClientRect();
  const radius = r.width / 2;
  const dx = e.clientX - (r.left + radius);
  const dy = e.clientY - (r.top + radius);
  const reach = radius * 0.75;
  stickMove = stickVector(dx, dy, reach);
  const len = Math.hypot(dx, dy);
  const k = len > reach ? reach / len : 1;
  knobEl.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
}
function releaseStick(e: PointerEvent): void {
  if (e.pointerId !== stickPointer) return;
  stickPointer = null;
  stickMove = { x: 0, z: 0 };
  stickEl.classList.add('idle');
  knobEl.style.transform = '';
}
stickEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  stickPointer = e.pointerId;
  stickEl.setPointerCapture(e.pointerId);
  stickEl.classList.remove('idle');
  moveStick(e);
});
stickEl.addEventListener('pointermove', (e) => {
  if (e.pointerId === stickPointer) moveStick(e);
});
stickEl.addEventListener('pointerup', releaseStick);
stickEl.addEventListener('pointercancel', releaseStick);

jumpBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  jumpQueued = true;
});

muteBtn.addEventListener('click', () => {
  unlockAudio();
  setMuted(!isMuted());
  syncMuteButton();
});

addEventListener('resize', () => stage?.resize());

/** Keys win over the stick when both are in use. */
function moveVector(): Vec2 {
  return heldDirs.size ? keyVector(heldDirs) : stickMove;
}

// --- loop ------------------------------------------------------------------------------------------------------

function frame(t: number): void {
  const dt = Math.max(0, Math.min(MAX_FRAME_DT, (t - lastFrame) / 1000));
  lastFrame = t;

  if (demoMode && demo) {
    // Demo mode: step the director via a fixed-timestep accumulator so wall-clock speed matches
    // across 30Hz/60Hz/120Hz displays, and lock Stage animation time to demo.time.
    const elapsed = demoStarted ? dt : 0;
    demoStarted = true;
    const stepped = advanceDemo(demo, demoAccumulator, elapsed);
    demoAccumulator = stepped.accumulator;
    game = demo.game;
    physics = demo.physics;
    if (stepped.events.length) handle(stepped.events);
    if (stepped.steps > 0 || hint === null) hint = guide(game);
    stage.update(game, physics, hint, stepped.steps * DEMO_DT, demo.time * 1000, heading);
    requestAnimationFrame(frame);
    return;
  }

  let move = moveVector();
  if (inFirstPerson) {
    // Left and right turn her (she does not turn while the prize wheel is open); up and down walk her.
    const steer = steerFirstPerson(move, heading);
    if (!game.busy) heading -= steer.turn * TURN_RATE * dt;
    move = steer.walk;
  }
  const jump = jumpQueued;
  jumpQueued = false;
  if (drive(physics, move, jump, game.busy)) sfx('jump');
  stepPhysics(physics, dt);

  // Landing after a real jump (not a little bump): a thump, dust and a squash.
  if (isGrounded(physics)) {
    if (airTime > MIN_AIR_S) {
      sfx('land');
      stage.landed();
    }
    airTime = 0;
  } else airTime += dt;

  const before = game.cat;
  game.cat = { x: physics.cat.position.x, z: physics.cat.position.z };
  walked += Math.hypot(game.cat.x - before.x, game.cat.z - before.z);
  if (walked > 4) hideHint();

  syncRolling(physics);
  const evs = touch(game, now());
  if (evs.length) handle(evs);
  tick(game, now());

  if (t - lastGuide > GUIDE_MS) {
    hint = guide(game);
    lastGuide = t;
  }
  if (spinning) wheelTicks();
  stage.update(game, physics, hint, dt, t, heading);
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  if (demoMode) {
    // Demo mode: skip profile writes entirely (read-only capture). Use a fixed rng for determinism.
    demo = newDemo(c, () => 0.5);
    game = demo.game;
    physics = demo.physics;
    coins = 0;
    const status: DemoStatus = {
      get finished() {
        return demo?.finished ?? false;
      },
      get time() {
        return demo?.time ?? 0;
      },
      get beatIndex() {
        return demo?.beatIndex ?? 0;
      },
      get beatCount() {
        return demo?.beats.length ?? 0;
      },
    };
    Object.defineProperty(window as DemoWindow, '__catCratesDemo', { value: status, configurable: true });
  } else {
    // One play per visit, counted in the shared profile.
    const p = await recordPlay(GAME_ID);
    coins = p.coins;
    game = newGame(c);
    physics = buildPhysics(game, c);
  }
  stage = new Stage(document.body, c, game);
  stage.setFirstPerson(inFirstPerson); // a view chosen before the town was drawn still applies
  buildWheel();
  syncMuteButton();
  hud();
  window.setTimeout(hideHint, HINT_MS);
  requestAnimationFrame(frame);
}

void boot();
