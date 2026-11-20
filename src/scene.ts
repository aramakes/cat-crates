// The 3D view: builds the town from the map and the rules, and draws the cat, the things, the quest guide and the
// little bursts of feedback every frame. It only reads the rules and the physics; nothing here changes them. The cat
// and items are built from primitives and emoji sprites; real GLTF models can replace them here later.
import * as THREE from 'three';
import type { Content, Item } from '../schemas/content.ts';
import { STRUCTURE } from '../schemas/content.ts';
import { HAPPY_MOOD, MAX_MOOD, type Game, type Guide, type Thing } from './game.ts';
import { CAT_RADIUS, YARN_RADIUS, type Physics } from './physics.ts';
import { solidRects } from './town.ts';

const SKY_TOP = '#1d1630';
const SKY_LOW = '#4a3566';
// Colours are kept to a realistic palette for a town: lawns, concrete footpaths, asphalt roads, brick houses, slate roofs.
const OUTSIDE = 0x3f5c36; // the fields beyond the town edge
const GRASS_A = 0x7ea65a;
const GRASS_B = 0x739c50;
const PATH = 0xc9c3b6; // concrete footpath
const ROAD = 0x4a4e55; // asphalt
const WINDOW = 0xbfe9ff;
const BRICK = 0xa8694f; // house walls and the town edge
const SLATE = 0x4d4a52; // roof coping on top of each wall
const GIFT = 0xe04848;
const RIBBON = 0xffd966;
const YARN = 0xff7aa2;
const GOLD = 0xffc94d;
const CREAM = 0xffe7c4;
const CAT_HAPPY = new THREE.Color(0xf7a24b);
const CAT_GRUMPY = new THREE.Color(0x9a8f9e);
const CONFETTI = [0xff5d7a, 0xffd966, 0x5ef2ff, 0xc77dff, 0x8fd17a];

// The cat's model is built at this radius and then scaled to the physics radius, so her shape and her size agree.
const MODEL_RADIUS = 0.32;
const CAT_SCALE = CAT_RADIUS / MODEL_RADIUS;
const ROOF_H = 0.12; // thickness of the roof coping

// Third person: the camera sits behind and above the cat. Tall (portrait) screens get a higher, wider view.
const CAMERA_WIDE = new THREE.Vector3(0, 9, 6.5);
const CAMERA_TALL = new THREE.Vector3(0, 11.5, 8);
const FOV_WIDE = 45;
const FOV_TALL = 58;
// First person: the camera is at the cat's eyes, a little in front of her head, and looks where she faces.
const EYE_HEIGHT = 0.37; // metres: an adult cat's eyes are about 0.25 m up; the model is a little larger than life
const EYE_FORWARD = 0.14;
const FOV_FIRST = 72;
const FADE_OPACITY = 0.3; // walls between the camera and the cat turn see-through so she is never hidden
const POP_IN = 0.45; // seconds for an item that comes back to grow back in
const SQUASH = 0.2; // seconds of squash when the cat lands

type Visual = {
  thing: Thing;
  root: THREE.Object3D;
  spin: THREE.Object3D | null; // rolling yarn: the ball that turns as it rolls
  bob: THREE.Object3D | null; // floating items: the sprite that bobs
  rolls: boolean;
  prev: { x: number; z: number };
  phase: number;
  wasGone: boolean;
  wasNear: boolean;
  appear: number; // seconds since it last came back
};

type Particle = {
  obj: THREE.Object3D;
  mat: THREE.Material;
  vel: THREE.Vector3;
  life: number;
  max: number;
  gravity: number;
  spin: number;
  grow: number;
  size: number;
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);
  private cameraOffset = CAMERA_WIDE;
  private textures = new Map<string, THREE.Texture>();
  private firstPerson = false;

  // the cat
  private cat = new THREE.Group(); // where she is, and the squash and stretch
  private model = new THREE.Group(); // her body, built at MODEL_RADIUS and scaled to the physics size
  private torso = new THREE.Group(); // everything but the paws, so the body can bob over the stepping paws
  private furMat = new THREE.MeshStandardMaterial({ color: CAT_HAPPY, roughness: 0.75 });
  private tail = new THREE.Group();
  private tailTip = new THREE.Group();
  private ears: THREE.Group[] = [];
  private eyes: THREE.Object3D[] = [];
  private paws: { mesh: THREE.Mesh; base: THREE.Vector3; offset: number }[] = [];
  private yaw = 0;
  private walkPhase = 0;
  private squash = 0;
  private nextBlink = 2000;
  private blinkUntil = 0;

  // the town
  private visuals: Visual[] = [];
  private walls: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  private wallMat = new THREE.MeshStandardMaterial({ color: BRICK, roughness: 0.9 });
  private wallFadeMat = new THREE.MeshStandardMaterial({ color: BRICK, roughness: 0.9, transparent: true, opacity: FADE_OPACITY, depthWrite: false });
  private roofMat = new THREE.MeshStandardMaterial({ color: SLATE, roughness: 0.7 });
  private glows: THREE.Mesh[] = [];

  // the quest guide: an arrow on the ground by the cat, and a beacon over the target
  private arrow: THREE.Mesh;
  private arrowMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  private beacon = new THREE.Group();
  private beaconCone: THREE.Mesh;
  private beaconRing: THREE.Mesh;
  private beaconRingMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });

  private particles: Particle[] = [];
  private bitGeo = new THREE.BoxGeometry(1, 1, 1);

  constructor(container: HTMLElement, content: Content, g: Game) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.zIndex = '0';
    container.insertBefore(this.renderer.domElement, container.firstChild);

    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog(SKY_LOW, 45, 110); // the town is wide, so the haze starts well past the camera
    this.buildLights(content);
    this.buildTown(content);
    this.buildCat();
    this.buildThings(content, g);
    const guideParts = this.buildGuide();
    this.arrow = guideParts.arrow;
    this.beaconCone = guideParts.cone;
    this.beaconRing = guideParts.ring;

    this.resize();
    // Start the camera already behind the cat, so the first frame does not swoop in.
    this.camera.position.set(g.cat.x, 0, g.cat.z).add(this.cameraOffset);
    this.camera.lookAt(g.cat.x, 0.3, g.cat.z);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.tall = w / h < 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.cameraOffset = this.tall ? CAMERA_TALL : CAMERA_WIDE;
    this.applyFov();
  }

  private tall = false;

  private applyFov(): void {
    this.camera.fov = this.firstPerson ? FOV_FIRST : this.tall ? FOV_TALL : FOV_WIDE;
    this.camera.updateProjectionMatrix();
  }

  /** The cat just landed from a jump: squash her and kick up some dust. */
  landed(): void {
    this.squash = SQUASH;
    const p = this.cat.position;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.spawnBit(0xe9d7a7, new THREE.Vector3(p.x + Math.sin(a) * 0.25, 0.05, p.z + Math.cos(a) * 0.25), new THREE.Vector3(Math.sin(a) * 1.2, 0.6, Math.cos(a) * 1.2), 0.4, 0.07, -2);
    }
  }

  /** Switch between the first-person view (her eyes) and the third-person view (behind and above her). */
  setFirstPerson(on: boolean): void {
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    this.cat.visible = !on; // in first person she is what the camera is inside, so she is not drawn
    this.applyFov();
  }

  /** Draw one frame. dt in seconds; time in milliseconds (for the animations). heading is used in first person. */
  update(g: Game, p: Physics, hint: Guide | null, dt: number, time: number, heading = 0): void {
    this.updateCat(g, p, dt, time);
    this.updateThings(dt, time);
    this.updateGuide(g, hint, time);
    this.updateParticles(dt);

    const pos = p.cat.position;
    // Walls standing between the camera and the cat fade, so she is never hidden behind one (third person only).
    for (const w of this.walls) {
      const between = !this.firstPerson && w.z > pos.z + 0.5 && w.z < pos.z + 7 && Math.abs(w.x - pos.x) < 1.6;
      w.mesh.material = between ? this.wallFadeMat : this.wallMat;
    }
    // The window's sunlight breathes gently.
    for (const glow of this.glows) (glow.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(time * 0.002) * 0.12;

    if (this.firstPerson) {
      // Her eyes, looking where she is turned to face. The view turns at once, so the controls feel direct.
      // Her centre is CAT_RADIUS above the ground when she stands, so the eyes follow her centre up when she jumps.
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const eyeY = pos.y - CAT_RADIUS + EYE_HEIGHT;
      this.camera.position.set(pos.x + fx * EYE_FORWARD, eyeY, pos.z + fz * EYE_FORWARD);
      this.camera.lookAt(pos.x + fx * 10, eyeY - 0.12, pos.z + fz * 10);
    } else {
      // The camera follows the cat at a fixed angle (so the keys always mean the same directions on screen), leaning a
      // little ahead of where she is walking.
      const v = p.cat.velocity;
      const lookX = pos.x + v.x * 0.25;
      const lookZ = pos.z + v.z * 0.25;
      const k = 1 - Math.exp(-4.5 * dt);
      this.camera.position.x += (lookX + this.cameraOffset.x - this.camera.position.x) * k;
      this.camera.position.y += (this.cameraOffset.y - this.camera.position.y) * k;
      this.camera.position.z += (lookZ + this.cameraOffset.z - this.camera.position.z) * k;
      this.camera.lookAt(this.camera.position.x - this.cameraOffset.x, 0.3, this.camera.position.z - this.cameraOffset.z);
    }

    this.renderer.render(this.scene, this.camera);
  }

  // --- the cat ------------------------------------------------------------------------------------------------

  private updateCat(g: Game, p: Physics, dt: number, time: number): void {
    const pos = p.cat.position;
    const v = p.cat.velocity;
    const speed = Math.hypot(v.x, v.z);
    const airborne = pos.y > CAT_RADIUS + 0.05;
    this.cat.position.set(pos.x, pos.y, pos.z);

    // Face where she walks.
    if (speed > 0.2) this.yaw = lerpAngle(this.yaw, Math.atan2(v.x, v.z), 1 - Math.exp(-12 * dt));
    this.cat.rotation.y = this.yaw;

    // Walk cycle: diagonal pairs of paws step in turn, the body bobs over them.
    if (speed > 0.2 && !airborne) this.walkPhase += dt * (6 + speed * 2.2);
    const stride = airborne ? 0 : Math.min(1, speed / 2);
    for (const paw of this.paws) {
      const s = Math.sin(this.walkPhase + paw.offset);
      paw.mesh.position.set(paw.base.x, paw.base.y + Math.max(0, s) * 0.09 * stride, paw.base.z + Math.cos(this.walkPhase + paw.offset) * 0.06 * stride);
    }
    this.torso.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.035 * stride;

    // Stretch on the way up, squash on landing.
    if (this.squash > 0) {
      this.squash = Math.max(0, this.squash - dt);
      const q = Math.sin((this.squash / SQUASH) * Math.PI);
      this.cat.scale.set(1 + 0.2 * q, 1 - 0.28 * q, 1 + 0.2 * q);
    } else {
      const s = Math.max(-0.12, Math.min(0.15, v.y * 0.025));
      this.cat.scale.set(1 - s * 0.5, 1 + s, 1 - s * 0.5);
    }

    // Tail: a lazy sway standing still, a quick wag walking; the tip follows a beat behind for a soft curl.
    const happy = g.mood >= HAPPY_MOOD;
    const rate = speed > 0.2 ? 0.014 : happy ? 0.004 : 0.0025;
    const swing = speed > 0.2 ? 0.5 : happy ? 0.45 : 0.25;
    this.tail.rotation.y = Math.sin(time * rate) * swing;
    this.tailTip.rotation.y = Math.sin(time * rate - 0.9) * swing * 0.9;

    // Mood: fur greys and the ears fold back as she gets grumpy.
    const m = g.mood / MAX_MOOD;
    this.furMat.color.lerpColors(CAT_GRUMPY, CAT_HAPPY, m);
    const fold = (1 - m) * 0.9;
    this.ears.forEach((ear, i) => {
      ear.rotation.x = -fold;
      ear.rotation.z = (i === 0 ? 1 : -1) * (0.18 + fold * 0.5);
    });

    // Blink now and then.
    if (time > this.nextBlink) {
      this.blinkUntil = time + 120;
      this.nextBlink = time + 2200 + Math.random() * 3000;
    }
    const eyeY = time < this.blinkUntil ? 0.12 : 1;
    for (const eye of this.eyes) eye.scale.y = eyeY;
  }

  private buildCat(): void {
    const fur = this.furMat;
    const cream = new THREE.MeshStandardMaterial({ color: CREAM, roughness: 0.8 });
    const pink = new THREE.MeshStandardMaterial({ color: 0xff8fb8, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1020, roughness: 0.25 });
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      return m;
    };

    const body = mesh(new THREE.SphereGeometry(MODEL_RADIUS, 28, 18), fur, 0, 0, 0);
    body.scale.set(1, 0.85, 1.18);
    const belly = mesh(new THREE.SphereGeometry(0.2, 18, 12), cream, 0, -0.07, 0.16);
    belly.scale.set(1, 0.85, 0.9);
    const head = mesh(new THREE.SphereGeometry(0.23, 24, 16), fur, 0, 0.22, 0.28);
    const muzzle = mesh(new THREE.SphereGeometry(0.1, 16, 10), cream, 0, 0.15, 0.44);
    muzzle.scale.set(1.3, 0.8, 0.8);
    const nose = mesh(new THREE.SphereGeometry(0.028, 8, 6), pink, 0, 0.2, 0.515);
    this.torso.add(body, belly, head, muzzle, nose);

    for (const side of [-1, 1]) {
      // Each eye is a small group so blinking squashes the eye and its shine together.
      const eye = new THREE.Group();
      eye.position.set(side * 0.085, 0.27, 0.47);
      const ball = mesh(new THREE.SphereGeometry(0.042, 12, 10), dark, 0, 0, 0);
      const shine = mesh(new THREE.SphereGeometry(0.013, 6, 5), white, side * -0.012, 0.016, 0.034);
      eye.add(ball, shine);
      this.eyes.push(eye);
      this.torso.add(eye);

      const ear = new THREE.Group();
      ear.position.set(side * 0.12, 0.4, 0.26);
      const outer = mesh(new THREE.ConeGeometry(0.085, 0.17, 4), fur, 0, 0.06, 0);
      outer.rotation.y = Math.PI / 4;
      const inner = mesh(new THREE.ConeGeometry(0.05, 0.11, 4), pink, 0, 0.045, 0.028);
      inner.rotation.y = Math.PI / 4;
      ear.add(outer, inner);
      this.ears.push(ear);
      this.torso.add(ear);
    }

    // Whiskers: three a side, fanning out from the muzzle.
    const pts: number[] = [];
    for (const side of [-1, 1]) {
      for (const dy of [0.035, 0, -0.035]) pts.push(side * 0.07, 0.16, 0.5, side * 0.3, 0.16 + dy * 1.6, 0.47);
    }
    const whiskerGeo = new THREE.BufferGeometry();
    whiskerGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.torso.add(new THREE.LineSegments(whiskerGeo, new THREE.LineBasicMaterial({ color: 0xfff4e0 })));

    // The tail: two pieces, the tip hinged on the end of the base, so a wag curls through it.
    const tailGeo = new THREE.CylinderGeometry(0.04, 0.034, 0.3, 8);
    tailGeo.translate(0, 0.15, 0);
    const tipGeo = new THREE.CylinderGeometry(0.034, 0.026, 0.28, 8);
    tipGeo.translate(0, 0.14, 0);
    const base = new THREE.Mesh(tailGeo, fur);
    base.rotation.x = -0.9;
    this.tail.position.set(0, 0.05, -0.32);
    this.tail.add(base);
    this.tailTip.position.set(0, 0.3, 0);
    // Swing about the base's axis after the curl, so the wag moves the tip (not just spins it on its own axis).
    this.tailTip.rotation.order = 'YXZ';
    this.tailTip.rotation.x = 0.55;
    this.tailTip.add(new THREE.Mesh(tipGeo, fur));
    base.add(this.tailTip);
    this.torso.add(this.tail);

    const pawGeo = new THREE.SphereGeometry(0.085, 12, 8);
    for (const [x, z, offset] of [[-0.14, 0.17, 0], [0.14, 0.17, Math.PI], [-0.14, -0.15, Math.PI], [0.14, -0.15, 0]] as const) {
      const paw = mesh(pawGeo, fur, x, -0.24, z);
      paw.scale.set(1, 0.75, 1.15);
      this.paws.push({ mesh: paw, base: paw.position.clone(), offset });
      this.model.add(paw);
    }

    this.model.add(this.torso);
    this.model.scale.setScalar(CAT_SCALE);
    this.cat.add(this.model);
    this.cat.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    this.scene.add(this.cat);
  }

  // --- the town -----------------------------------------------------------------------------------------------

  private buildLights(content: Content): void {
    const w = content.map[0].length;
    const h = content.map.length;
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a3b5c, 1.5));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.1);
    sun.position.set(w / 2 + 8, 14, h / 2 + 6);
    sun.target.position.set(w / 2, 0, h / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    const half = Math.max(w, h) / 2 + 4;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 50 });
    this.scene.add(sun, sun.target);
  }

  private buildTown(content: Content): void {
    const w = content.map[0].length;
    const h = content.map.length;
    const wallH = content.world.wallHeight;

    // The land outside the town, so the walls do not float in the dark.
    const outside = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ color: OUTSIDE, roughness: 1 }));
    outside.rotation.x = -Math.PI / 2;
    outside.position.set(w / 2, -0.12, h / 2);
    this.scene.add(outside);

    // Floor tiles: one instanced mesh per kind of floor, instead of a mesh per cell.
    const kinds: Record<string, { mat: THREE.Material; cells: [number, number][] }> = {
      a: { mat: new THREE.MeshStandardMaterial({ color: GRASS_A, roughness: 0.95 }), cells: [] },
      b: { mat: new THREE.MeshStandardMaterial({ color: GRASS_B, roughness: 0.95 }), cells: [] },
      path: { mat: new THREE.MeshStandardMaterial({ color: PATH, roughness: 0.9 }), cells: [] },
      road: { mat: new THREE.MeshStandardMaterial({ color: ROAD, roughness: 0.95 }), cells: [] },
      window: { mat: new THREE.MeshStandardMaterial({ color: WINDOW, roughness: 0.4, emissive: WINDOW, emissiveIntensity: 0.3 }), cells: [] },
    };
    content.map.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        // The cat starts on the road, so her start tile is road too.
        const kind =
          ch === STRUCTURE.path ? 'path' : ch === STRUCTURE.road || ch === STRUCTURE.start ? 'road' : ch === STRUCTURE.place ? 'window' : (x + y) % 2 ? 'a' : 'b';
        kinds[kind].cells.push([x, y]);
        if (ch === STRUCTURE.place) this.addGlow(x + 0.5, y + 0.5);
      }),
    );

    // The solid parts (houses, the town edge) as merged boxes, each with a slate coping on top.
    const roofMat = this.roofMat;
    for (const s of solidRects(content.map)) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(s.w, wallH, s.d), this.wallMat);
      wall.position.set(s.x + s.w / 2, wallH / 2, s.z + s.d / 2);
      wall.castShadow = true;
      wall.receiveShadow = true;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.08, ROOF_H, s.d + 0.08), roofMat);
      roof.position.set(s.x + s.w / 2, wallH + ROOF_H / 2, s.z + s.d / 2);
      roof.castShadow = true;
      this.scene.add(wall, roof);
      this.walls.push({ mesh: wall, x: s.x + s.w / 2, z: s.z + s.d / 2 });
    }
    const floorGeo = new THREE.BoxGeometry(1, 0.1, 1);
    const m = new THREE.Matrix4();
    for (const { mat, cells } of Object.values(kinds)) {
      if (!cells.length) continue;
      const tiles = new THREE.InstancedMesh(floorGeo, mat, cells.length);
      cells.forEach(([x, y], i) => tiles.setMatrixAt(i, m.makeTranslation(x + 0.5, -0.05, y + 0.5)));
      tiles.receiveShadow = true;
      this.scene.add(tiles);
    }
  }

  /** A soft pool of light on the floor (the sunny window). */
  private addGlow(x: number, z: number): void {
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 2.2),
      new THREE.MeshBasicMaterial({ map: this.radialTexture('#fff3b0'), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(x, 0.02, z);
    this.glows.push(glow);
    this.scene.add(glow);
  }

  private buildThings(content: Content, g: Game): void {
    const items = new Map<string, Item>(content.items.map((i) => [i.id, i]));
    const blobGeo = new THREE.PlaneGeometry(0.62, 0.62);
    blobGeo.rotateX(-Math.PI / 2);
    const blobMat = new THREE.MeshBasicMaterial({ map: this.radialTexture('#000000'), transparent: true, opacity: 0.35, depthWrite: false });
    for (const t of g.things) {
      const vis = this.makeVisual(t, items.get(t.id));
      if (vis.bob) {
        // Floating items get a soft shadow on the floor, so they read as sitting in the town, not pasted on it.
        const blob = new THREE.Mesh(blobGeo, blobMat);
        blob.position.y = 0.015;
        vis.root.add(blob);
      }
      vis.root.position.set(t.home.x, 0, t.home.z);
      this.scene.add(vis.root);
      this.visuals.push(vis);
    }
  }

  private makeVisual(t: Thing, item: Item | undefined): Visual {
    const base: Visual = {
      thing: t,
      root: new THREE.Group(),
      spin: null,
      bob: null,
      rolls: false,
      prev: { x: t.home.x, z: t.home.z },
      phase: Math.random() * 6,
      wasGone: t.gone,
      wasNear: false,
      appear: POP_IN,
    };
    const root = base.root;
    if (t.kind === 'crate') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.62), new THREE.MeshStandardMaterial({ color: GIFT, roughness: 0.55 }));
      box.position.y = 0.25;
      const ribbonMat = new THREE.MeshStandardMaterial({ color: RIBBON, roughness: 0.4, metalness: 0.2 });
      const ribbonA = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.52, 0.12), ribbonMat);
      ribbonA.position.y = 0.25;
      const ribbonB = ribbonA.clone();
      ribbonB.rotation.y = Math.PI / 2;
      const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(0.07, 0.025, 40, 6, 2, 3), ribbonMat);
      bow.position.y = 0.55;
      root.add(box, ribbonA, ribbonB, bow);
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      return base;
    }
    if (t.kind === 'place') {
      const sun = this.emojiSprite('☀️', 0.9);
      sun.position.y = 0.75;
      root.add(sun);
      return { ...base, bob: sun };
    }
    if (item?.rolls) {
      const spin = new THREE.Mesh(new THREE.SphereGeometry(YARN_RADIUS, 20, 14), new THREE.MeshStandardMaterial({ color: YARN, roughness: 0.9 }));
      // A few loops of thread round the ball, so you can see it roll.
      const threadMat = new THREE.MeshStandardMaterial({ color: 0xd94f7d, roughness: 0.9 });
      for (const [rx, ry] of [[0, 0], [Math.PI / 2, 0.4], [0.7, 1.4]]) {
        const loop = new THREE.Mesh(new THREE.TorusGeometry(YARN_RADIUS * 0.98, 0.012, 6, 32), threadMat);
        loop.rotation.set(rx, ry, 0);
        spin.add(loop);
      }
      spin.position.y = YARN_RADIUS;
      spin.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
      root.add(spin);
      return { ...base, spin, rolls: true };
    }
    const sprite = this.emojiSprite(item?.emoji ?? '?', 0.7);
    sprite.position.y = 0.55;
    root.add(sprite);
    return { ...base, bob: sprite };
  }

  private updateThings(dt: number, time: number): void {
    for (const vis of this.visuals) {
      const t = vis.thing;
      const pos = vis.root.position;

      // Just picked up or opened: a burst where it was.
      if (t.gone && !vis.wasGone) {
        if (t.kind === 'crate') this.confetti(pos);
        else if (t.kind === 'like') this.hearts(pos);
      }
      // Just came back: grow back in.
      if (!t.gone && vis.wasGone) vis.appear = 0;
      // Just bumped into something she hates: an angry puff over her head.
      if (t.kind === 'dislike' && t.near && !vis.wasNear) this.puff();
      vis.wasGone = t.gone;
      vis.wasNear = t.near;

      vis.root.visible = !t.gone;
      if (t.gone) continue;

      if (vis.appear < POP_IN) {
        vis.appear += dt;
        vis.root.scale.setScalar(easeOutBack(Math.min(1, vis.appear / POP_IN)));
      }
      if (vis.rolls) {
        const dx = t.pos.x - vis.prev.x;
        const dz = t.pos.z - vis.prev.z;
        pos.set(t.pos.x, 0, t.pos.z);
        if (vis.spin) {
          // Roll about the axis across the direction of travel.
          const dist = Math.hypot(dx, dz);
          if (dist > 1e-5) vis.spin.rotateOnWorldAxis(new THREE.Vector3(dz / dist, 0, -dx / dist), dist / YARN_RADIUS);
        }
        vis.prev = { x: t.pos.x, z: t.pos.z };
      }
      if (vis.bob) vis.bob.position.y = (t.kind === 'place' ? 0.75 : 0.55) + Math.sin(time * 0.0025 + vis.phase) * 0.06;
      if (t.kind === 'crate') {
        // Gifts wiggle now and then to say "open me".
        const wiggle = Math.max(0, Math.sin(time * 0.0016 + vis.phase) - 0.8) * 5;
        vis.root.rotation.y = Math.sin(time * 0.03) * 0.12 * wiggle;
        pos.y = Math.abs(Math.sin(time * 0.015)) * 0.05 * wiggle;
      }
    }
  }

  // --- the quest guide ----------------------------------------------------------------------------------------

  private buildGuide(): { arrow: THREE.Mesh; cone: THREE.Mesh; ring: THREE.Mesh } {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.24);
    shape.lineTo(0.17, -0.02);
    shape.lineTo(0.06, 0.02);
    shape.lineTo(0, -0.06);
    shape.lineTo(-0.06, 0.02);
    shape.lineTo(-0.17, -0.02);
    shape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(shape);
    arrowGeo.scale(1.8, 1.8, 1);
    arrowGeo.rotateX(Math.PI / 2); // lie flat, tip pointing along +z
    const arrow = new THREE.Mesh(arrowGeo, this.arrowMat);
    arrow.renderOrder = 2;
    this.scene.add(arrow);

    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.5, 4),
      new THREE.MeshStandardMaterial({ color: GOLD, emissive: GOLD, emissiveIntensity: 0.6, roughness: 0.3 }),
    );
    cone.rotation.x = Math.PI; // point down at the target
    const ringGeo = new THREE.RingGeometry(0.4, 0.52, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this.beaconRingMat);
    ring.position.y = 0.03;
    this.beacon.add(cone, ring);
    this.scene.add(this.beacon);
    return { arrow, cone, ring };
  }

  private updateGuide(g: Game, hint: Guide | null, time: number): void {
    const show = hint !== null && !g.busy;
    this.beacon.visible = show;
    if (!hint || !show) {
      this.arrow.visible = false;
      return;
    }
    const tp = hint.target.pos;
    this.beacon.position.set(tp.x, 0, tp.z);
    this.beaconCone.position.y = 1.35 + Math.sin(time * 0.005) * 0.12;
    this.beaconCone.rotation.y = time * 0.002;
    const pulse = (time % 1200) / 1200;
    this.beaconRing.scale.setScalar(0.8 + pulse * 0.6);
    this.beaconRingMat.opacity = 0.75 * (1 - pulse);

    // The arrow sits on the ground just in front of the cat, pointing along the route; it hides once she is close.
    const cat = this.cat.position;
    const far = Math.hypot(tp.x - cat.x, tp.z - cat.z) > 1.5;
    this.arrow.visible = far;
    if (far) {
      const r = 0.85 + Math.sin(time * 0.008) * 0.07;
      this.arrow.position.set(cat.x + hint.toward.x * r, 0.04, cat.z + hint.toward.z * r);
      this.arrow.rotation.y = Math.atan2(hint.toward.x, hint.toward.z);
      this.arrowMat.opacity = 0.65 + Math.sin(time * 0.008) * 0.2;
    }
  }

  // --- bursts -------------------------------------------------------------------------------------------------

  private hearts(at: THREE.Vector3): void {
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3(Math.sin(a) * 0.6, 1.6 + Math.random() * 0.8, Math.cos(a) * 0.6);
      this.spawnEmoji(i % 3 === 0 ? '✨' : '💖', at.clone().setY(0.6), v, 0.9, 0.32, -1.5);
    }
  }

  private confetti(at: THREE.Vector3): void {
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = 3 + Math.random() * 2.5;
      const out = 0.8 + Math.random() * 1.6;
      const v = new THREE.Vector3(Math.sin(a) * out, up, Math.cos(a) * out);
      this.spawnBit(CONFETTI[i % CONFETTI.length], at.clone().setY(0.5), v, 1.4 + Math.random() * 0.4, 0.08, -7, true);
    }
    this.spawnEmoji('🎁', at.clone().setY(0.7), new THREE.Vector3(0, 2.2, 0), 0.7, 0.6, -2, 1.8);
  }

  private puff(): void {
    const p = this.cat.position;
    this.spawnEmoji('💢', new THREE.Vector3(p.x, p.y + 0.75, p.z), new THREE.Vector3(0, 0.6, 0), 0.8, 0.42, 0, 0.6);
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawnBit(0xb8b0bd, new THREE.Vector3(p.x, p.y + 0.2, p.z), new THREE.Vector3(Math.sin(a) * 1.1, 0.8 + Math.random(), Math.cos(a) * 1.1), 0.5, 0.11, -1, false, 1.5);
    }
  }

  private spawnEmoji(emoji: string, at: THREE.Vector3, vel: THREE.Vector3, life: number, size: number, gravity: number, grow = 0): void {
    const mat = new THREE.SpriteMaterial({ map: this.emojiTexture(emoji), transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(at);
    sprite.scale.setScalar(size);
    this.addParticle(sprite, mat, vel, life, gravity, 0, grow, size);
  }

  private spawnBit(color: number, at: THREE.Vector3, vel: THREE.Vector3, life: number, size: number, gravity: number, tumble = false, grow = 0): void {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const bit = new THREE.Mesh(this.bitGeo, mat);
    bit.position.copy(at);
    bit.scale.set(size, tumble ? size * 0.25 : size, size);
    bit.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.addParticle(bit, mat, vel, life, gravity, tumble ? 8 + Math.random() * 8 : 0, grow, size);
  }

  private addParticle(obj: THREE.Object3D, mat: THREE.Material, vel: THREE.Vector3, life: number, gravity: number, spin: number, grow: number, size: number): void {
    this.particles.push({ obj, mat, vel, life, max: life, gravity, spin, grow, size });
    this.scene.add(obj);
  }

  private updateParticles(dt: number): void {
    this.particles = this.particles.filter((pt) => {
      pt.life -= dt;
      if (pt.life <= 0) {
        this.scene.remove(pt.obj);
        pt.mat.dispose(); // emoji textures are shared and cached, so only the material goes
        return false;
      }
      pt.vel.y += pt.gravity * dt;
      // Confetti flutters: air drag keeps it drifting down instead of dropping like a stone.
      if (pt.spin) pt.vel.multiplyScalar(1 - 1.8 * dt);
      pt.obj.position.addScaledVector(pt.vel, dt);
      if (pt.obj.position.y < 0.02) {
        pt.obj.position.y = 0.02;
        pt.vel.set(pt.vel.x * 0.5, 0, pt.vel.z * 0.5);
      }
      if (pt.spin) {
        pt.obj.rotation.x += pt.spin * dt;
        pt.obj.rotation.z += pt.spin * 0.7 * dt;
      }
      if (pt.grow) {
        const s = 1 + pt.grow * (1 - pt.life / pt.max);
        if (pt.obj instanceof THREE.Sprite) pt.obj.scale.setScalar(pt.size * s);
        else pt.obj.scale.multiplyScalar(1 + pt.grow * dt);
      }
      (pt.mat as THREE.Material & { opacity: number }).opacity = Math.min(1, (pt.life / pt.max) * 2);
      return true;
    });
  }

  // --- textures -----------------------------------------------------------------------------------------------

  private emojiSprite(emoji: string, size: number): THREE.Sprite {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.emojiTexture(emoji), transparent: true, depthWrite: false }));
    sprite.scale.set(size, size, 1);
    return sprite;
  }

  private emojiTexture(emoji: string): THREE.Texture {
    const cached = this.textures.get(emoji);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.font = '96px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 64, 70);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set(emoji, tex);
    return tex;
  }

  /** A soft round spot fading to clear at the edge (shadows and glows). */
  private radialTexture(color: string): THREE.Texture {
    const key = `radial:${color}`;
    const cached = this.textures.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.set(key, tex);
    return tex;
  }
}

function skyTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, SKY_TOP);
  grad.addColorStop(1, SKY_LOW);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Overshoot a little and settle: things pop in rather than fade in. */
function easeOutBack(x: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Turn from angle a toward b the short way round (radians). */
function lerpAngle(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}
