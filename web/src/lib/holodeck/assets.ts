// The 20 Holodeck assets, built from primitives in code: nothing is downloaded, so every asset is original. Each one
// matches its catalogue size at scale 1, stands on its bottom centre and faces +z. Particles (fire, smoke, rain, snow)
// are a pure function of time, so a frame at a given t always looks the same: screenshots are reproducible.
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, ConeGeometry, DataTexture, CylinderGeometry,
  DodecahedronGeometry, Group, IcosahedronGeometry, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial,
  type Object3D, PointLight, Points, PointsMaterial, TorusGeometry,
} from 'three';
import type { AssetId } from './scene';

/** A soft round dot, so particles aren't drawn as squares. Built from bytes: no canvas, no image download. */
let dot: DataTexture | undefined;
function softDot(): DataTexture {
  if (dot) return dot;
  const n = 32, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2);
    data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - d) ** 1.5)], (y * n + x) * 4);
  }
  dot = new DataTexture(data, n, n);
  dot.needsUpdate = true;
  return dot;
}

/** Called every frame with the time in seconds; `motion` is false under prefers-reduced-motion. */
export type Update = (t: number, motion: boolean) => void;

export interface Built {
  root: Group;
  /** Materials that take the object's colour override. */
  tint: MeshStandardMaterial[];
  update?: Update;
  /** Light sources, dimmed or flickered by the animate presets. */
  lights: PointLight[];
}

/** Small deterministic PRNG (mulberry32), seeded per object so books, leaves and particles are stable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const hash = (s: string): number => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

const mat = (color: string, extra: Partial<{ emissive: string; emissiveIntensity: number; roughness: number; metalness: number; transparent: boolean; opacity: number }> = {}) =>
  new MeshStandardMaterial({ color, flatShading: true, roughness: 0.8, metalness: 0.05, ...extra });

function solid<T extends Object3D>(o: T): T {
  o.traverse((c) => { if (c instanceof Mesh) { c.castShadow = true; c.receiveShadow = true; } });
  return o;
}

/** A box whose bottom sits at y. */
function box(w: number, h: number, d: number, m: MeshStandardMaterial, x = 0, y = 0, z = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), m);
  mesh.position.set(x, y + h / 2, z);
  return solid(mesh);
}

function cyl(rTop: number, rBottom: number, h: number, m: MeshStandardMaterial, x = 0, y = 0, z = 0, sides = 8): Mesh {
  const mesh = new Mesh(new CylinderGeometry(rTop, rBottom, h, sides), m);
  mesh.position.set(x, y + h / 2, z);
  return solid(mesh);
}

function group(...children: Object3D[]): Group {
  const g = new Group();
  children.forEach((c) => g.add(c));
  return g;
}

interface ParticleSpec {
  count: number;
  /** Half-extent of the spawn area on x and z, and its height range. */
  spread: [number, number];
  height: [number, number];
  /** Vertical speed range (m/s; negative falls). */
  rise: [number, number];
  /** Horizontal drift speed. */
  drift: number;
  life: number;
  size: number;
  color: string;
  opacity: number;
  additive: boolean;
}

/**
 * three.js works out a geometry's bounding sphere once, on the first frame that draws it, and orders transparent
 * objects by its centre. Particles move, so that centre (and with it which of sparks and flames is drawn first)
 * depended on the clock time of the first frame. Fixed here, at t = 1.5, the draw order is the same on every frame.
 */
function fixBounds(geo: BufferGeometry): void {
  geo.computeBoundingSphere();
}

/** Points that live `life` seconds and respawn; position is a pure function of t. */
function particles(spec: ParticleSpec, seed: number): { points: Points; update: Update } {
  const r = rng(seed);
  const base = new Float32Array(spec.count * 3), vel = new Float32Array(spec.count * 3), phase = new Float32Array(spec.count);
  for (let i = 0; i < spec.count; i++) {
    base.set([(r() * 2 - 1) * spec.spread[0], spec.height[0] + r() * (spec.height[1] - spec.height[0]), (r() * 2 - 1) * spec.spread[1]], i * 3);
    vel.set([(r() * 2 - 1) * spec.drift, spec.rise[0] + r() * (spec.rise[1] - spec.rise[0]), (r() * 2 - 1) * spec.drift], i * 3);
    phase[i] = r() * spec.life;
  }
  const pos = new Float32Array(spec.count * 3);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const points = new Points(geo, new PointsMaterial({
    color: spec.color, size: spec.size, map: softDot(), transparent: true, opacity: spec.opacity, depthWrite: false,
    blending: spec.additive ? AdditiveBlending : undefined,
  }));
  points.frustumCulled = false;
  const update: Update = (t, motion) => {
    const time = motion ? t : 1.5;
    for (let i = 0; i < spec.count; i++) {
      const age = (time + phase[i]) % spec.life;
      for (let k = 0; k < 3; k++) pos[i * 3 + k] = base[i * 3 + k] + vel[i * 3 + k] * age;
      if (spec.rise[1] < 0 && pos[i * 3 + 1] < 0) pos[i * 3 + 1] += spec.height[1];
    }
    geo.attributes.position.needsUpdate = true;
  };
  update(1.5, false);
  fixBounds(geo);
  return { points, update };
}

function rainStreaks(seed: number): { lines: LineSegments; update: Update } {
  const count = 800, r = rng(seed), top = 6, speed = 9, len = 0.3;
  const base = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) base.set([(r() * 2 - 1) * 10, r() * top, (r() * 2 - 1) * 10], i * 3);
  const pos = new Float32Array(count * 6);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  const lines = new LineSegments(geo, new LineBasicMaterial({ color: '#aebdd6', transparent: true, opacity: 0.35 }));
  lines.frustumCulled = false;
  const update: Update = (t, motion) => {
    const time = motion ? t : 1.5;
    for (let i = 0; i < count; i++) {
      const y = (((base[i * 3 + 1] - time * speed) % top) + top) % top;
      pos.set([base[i * 3], y, base[i * 3 + 2], base[i * 3] + 0.03, y + len, base[i * 3 + 2]], i * 6);
    }
    geo.attributes.position.needsUpdate = true;
  };
  update(1.5, false);
  fixBounds(geo);
  return { lines, update };
}

const WOOD = '#8a5a3b', DARK = '#2b2f36', METAL = '#7c8590', LEAF = '#3f8a4a';

type Builder = (seed: number) => Built;

const plain = (root: Group, tint: MeshStandardMaterial[] = [], extra: Partial<Built> = {}): Built => ({ root, tint, lights: [], ...extra });

export const BUILDERS: Record<AssetId, Builder> = {
  wall: () => {
    const m = mat('#c9c4b8');
    return plain(group(box(4, 3, 0.2, m), box(4, 0.12, 0.24, mat('#8f8a80'))), [m]);
  },
  window: () => {
    const frame = mat('#e8e6e0');
    const glass = mat('#bfe3ff', { transparent: true, opacity: 0.75, emissive: '#6fa8d8', emissiveIntensity: 0.2, roughness: 0.1 });
    glass.userData.role = 'glass';
    const g = group(
      box(1.4, 0.08, 0.1, frame), box(1.4, 0.08, 0.1, frame, 0, 1.12), box(0.08, 1.2, 0.1, frame, -0.66), box(0.08, 1.2, 0.1, frame, 0.66),
      box(0.05, 1.04, 0.06, frame, 0, 0.08), box(1.24, 1.04, 0.02, glass, 0, 0.08),
    );
    return plain(g, [frame]);
  },
  server_rack: (seed) => {
    const body = mat(DARK, { metalness: 0.4, roughness: 0.5 });
    const unit = mat('#3a414b', { metalness: 0.3 });
    const green = mat('#1a3', { emissive: '#3f6', emissiveIntensity: 1.4 });
    const amber = mat('#a60', { emissive: '#fb3', emissiveIntensity: 1.2 });
    const g = group(box(0.6, 2, 1, body));
    const r = rng(seed);
    for (let i = 0; i < 9; i++) {
      const y = 0.15 + i * 0.2;
      g.add(box(0.52, 0.16, 0.02, unit, 0, y, 0.5));
      g.add(box(0.03, 0.03, 0.02, r() > 0.3 ? green : amber, -0.2 + r() * 0.08, y + 0.06, 0.515));
      g.add(box(0.03, 0.03, 0.02, green, 0.18, y + 0.06, 0.515));
    }
    const update: Update = (t, motion) => {
      if (!motion) return;
      green.emissiveIntensity = 0.8 + 0.8 * Number(Math.sin(t * 7.3) > 0);
      amber.emissiveIntensity = 0.6 + 0.8 * Number(Math.sin(t * 3.1 + 1) > 0.4);
    };
    return plain(g, [body], { update });
  },
  desk: () => {
    const top = mat('#b08a63'), leg = mat(METAL, { metalness: 0.5 });
    const g = group(box(1.6, 0.05, 0.8, top, 0, 0.7));
    for (const [x, z] of [[-0.74, -0.34], [0.74, -0.34], [-0.74, 0.34], [0.74, 0.34]]) g.add(box(0.05, 0.7, 0.05, leg, x, 0, z));
    return plain(g, [top]);
  },
  chair: () => {
    const seat = mat('#3b4a6b'), frame = mat('#22252b', { metalness: 0.4 });
    const g = group(box(0.5, 0.08, 0.5, seat, 0, 0.45), box(0.5, 0.42, 0.06, seat, 0, 0.53, -0.22), cyl(0.03, 0.03, 0.4, frame, 0, 0.05));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      g.add(box(0.04, 0.04, 0.27, frame, Math.sin(a) * 0.13, 0.02, Math.cos(a) * 0.13).rotateY(a));
    }
    return plain(g, [seat]);
  },
  monitor: () => {
    const shell = mat('#1d2026', { metalness: 0.3 });
    const screen = mat('#0b2a44', { emissive: '#4fb3ff', emissiveIntensity: 1.1, roughness: 0.3 });
    const g = group(box(0.22, 0.015, 0.14, shell), box(0.04, 0.12, 0.04, shell, 0, 0.015, -0.02),
      box(0.6, 0.3, 0.04, shell, 0, 0.12, 0), box(0.56, 0.26, 0.005, screen, 0, 0.14, 0.021));
    return plain(g, [shell]);
  },
  lamp: () => {
    const metal = mat('#2c2c2c', { metalness: 0.5 });
    const shade = mat('#f3e2b6', { emissive: '#ffd58a', emissiveIntensity: 1.2, transparent: true, opacity: 0.95 });
    const light = new PointLight('#ffcf8a', 7, 7, 2);
    light.position.set(0, 1.35, 0);
    light.castShadow = false;
    const g = group(cyl(0.18, 0.2, 0.04, metal), cyl(0.02, 0.02, 1.3, metal, 0, 0.04), cyl(0.12, 0.2, 0.26, shade, 0, 1.3), light);
    return plain(g, [shade], { lights: [light] });
  },
  mug: () => {
    const m = mat('#e44b3a');
    const handle = new Mesh(new TorusGeometry(0.03, 0.008, 6, 10), m);
    handle.position.set(0.05, 0.06, 0);
    return plain(group(cyl(0.045, 0.04, 0.12, m, 0, 0, 0, 10), solid(handle)), [m]);
  },
  plant: (seed) => {
    const pot = mat('#b5653e'), leaf = mat(LEAF);
    const g = group(cyl(0.2, 0.15, 0.35, pot));
    const r = rng(seed);
    for (let i = 0; i < 7; i++) {
      const l = new Mesh(new ConeGeometry(0.08, 0.6, 4), leaf);
      const a = (i / 7) * Math.PI * 2 + r() * 0.4;
      l.position.set(Math.sin(a) * 0.1, 0.6 + r() * 0.1, Math.cos(a) * 0.1);
      l.rotation.set(Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5);
      g.add(solid(l));
    }
    return plain(g, [leaf]);
  },
  bookshelf: (seed) => {
    const wood = mat(WOOD);
    const g = group(box(1.2, 2, 0.04, wood, 0, 0, -0.18), box(0.04, 2, 0.4, wood, -0.58), box(0.04, 2, 0.4, wood, 0.58));
    const r = rng(seed);
    const colours = ['#a33', '#36a', '#da3', '#3a6', '#eee', '#535'];
    for (let s = 0; s < 5; s++) {
      const y = s * 0.48;
      g.add(box(1.16, 0.04, 0.38, wood, 0, y));
      let x = -0.54;
      while (x < 0.5 && s < 4) {
        const w = 0.04 + r() * 0.05, h = 0.25 + r() * 0.15;
        g.add(box(w, h, 0.28, mat(colours[Math.floor(r() * colours.length)]), x + w / 2, y + 0.04, 0));
        x += w + 0.005;
      }
    }
    return plain(g, [wood]);
  },
  crate: () => {
    const m = mat('#a87a4a'), edge = mat('#7a5531');
    const g = group(box(0.8, 0.8, 0.8, m));
    for (const y of [0, 0.74]) for (const z of [-0.37, 0.37]) g.add(box(0.82, 0.06, 0.06, edge, 0, y, z));
    return plain(g, [m]);
  },
  person: () => {
    const shirt = mat('#4a7bd0'), trousers = mat('#2d3340'), skin = mat('#c9a184');
    const head = new Mesh(new IcosahedronGeometry(0.12, 1), skin);
    head.position.set(0, 1.6, 0);
    const g = group(box(0.14, 0.85, 0.18, trousers, -0.09), box(0.14, 0.85, 0.18, trousers, 0.09),
      box(0.42, 0.6, 0.24, shirt, 0, 0.85), box(0.1, 0.55, 0.12, shirt, -0.27, 0.9), box(0.1, 0.55, 0.12, shirt, 0.27, 0.9),
      cyl(0.05, 0.05, 0.06, skin, 0, 1.45), solid(head));
    return plain(g, [shirt]);
  },
  cat: () => {
    const fur = mat('#d98a3d');
    const head = new Mesh(new IcosahedronGeometry(0.07, 0), fur);
    head.position.set(0, 0.24, 0.2);
    const tail = cyl(0.015, 0.02, 0.28, fur, 0, 0.1, -0.22);
    tail.rotation.x = -0.9;
    const g = group(box(0.18, 0.14, 0.34, fur, 0, 0.06), box(0.04, 0.06, 0.04, fur, -0.06, 0, 0.12), box(0.04, 0.06, 0.04, fur, 0.06, 0, 0.12),
      solid(head), cyl(0, 0.03, 0.05, fur, -0.04, 0.28, 0.2, 4), cyl(0, 0.03, 0.05, fur, 0.04, 0.28, 0.2, 4), tail);
    return plain(g, [fur]);
  },
  tree: (seed) => {
    const bark = mat('#6b4a2f'), leaf = mat('#3f7f3a');
    const g = group(cyl(0.14, 0.2, 1.6, bark));
    const r = rng(seed);
    for (let i = 0; i < 3; i++) {
      const blob = new Mesh(new IcosahedronGeometry(0.75 - i * 0.12, 0), leaf);
      blob.position.set((r() - 0.5) * 0.5, 1.9 + i * 0.6, (r() - 0.5) * 0.5);
      g.add(solid(blob));
    }
    return plain(g, [leaf]);
  },
  rock: (seed) => {
    const m = mat('#7d7f83');
    const rock = new Mesh(new DodecahedronGeometry(0.5, 0), m);
    rock.scale.set(1, 0.6, 1);
    rock.position.y = 0.3;
    rock.rotation.y = rng(seed)() * Math.PI;
    return plain(group(solid(rock)), [m]);
  },
  bench: () => {
    const wood = mat('#9a6b42'), iron = mat('#2a2a2a', { metalness: 0.5 });
    const g = group(box(0.06, 0.42, 0.45, iron, -0.7), box(0.06, 0.42, 0.45, iron, 0.7));
    for (const z of [-0.16, 0, 0.16]) g.add(box(1.6, 0.05, 0.13, wood, 0, 0.42, z));
    return plain(g, [wood]);
  },
  fire: (seed) => {
    const core = mat('#ff7a1a', { emissive: '#ff5a00', emissiveIntensity: 2.2, transparent: true, opacity: 0.9 });
    const tip = mat('#ffd34d', { emissive: '#ffb000', emissiveIntensity: 2.4, transparent: true, opacity: 0.85 });
    const flames = group(cyl(0, 0.22, 0.55, core, 0, 0, 0, 6), cyl(0, 0.13, 0.75, tip, 0.05, 0, 0.03, 5), cyl(0, 0.12, 0.45, core, -0.1, 0, -0.05, 5));
    flames.traverse((c) => { if (c instanceof Mesh) c.castShadow = false; });
    const sparks = particles({ count: 90, spread: [0.22, 0.22], height: [0, 0.15], rise: [0.7, 1.4], drift: 0.12, life: 0.8, size: 0.07, color: '#ffb347', opacity: 0.9, additive: true }, seed);
    const light = new PointLight('#ff8a2a', 9, 6, 2);
    light.position.set(0, 0.6, 0);
    const update: Update = (t, motion) => {
      sparks.update(t, motion);
      if (!motion) return;
      const f = 1 + 0.12 * Math.sin(t * 17) + 0.08 * Math.sin(t * 29 + 1.3);
      flames.scale.set(1, f, 1);
      light.intensity = 9 * f;
    };
    return plain(group(flames, sparks.points, light), [core], { update, lights: [light] });
  },
  smoke: (seed) => {
    const puffs = particles({ count: 70, spread: [0.25, 0.25], height: [0, 0.2], rise: [0.35, 0.6], drift: 0.12, life: 3.6, size: 0.45, color: '#8a8d92', opacity: 0.35, additive: false }, seed);
    return plain(group(puffs.points), [], { update: puffs.update });
  },
  rain: (seed) => {
    const r = rainStreaks(seed);
    return plain(group(r.lines), [], { update: r.update });
  },
  snow: (seed) => {
    const flakes = particles({ count: 900, spread: [10, 10], height: [0, 6], rise: [-0.9, -0.5], drift: 0.15, life: 7, size: 0.07, color: '#ffffff', opacity: 0.9, additive: false }, seed);
    return plain(group(flakes.points), [], { update: flakes.update });
  },
};

/** Builds one asset. Every build makes its own materials, so a colour override only recolours this object. */
export function build(asset: AssetId, id: string, color?: string): Built {
  const built = BUILDERS[asset](hash(id));
  if (color) built.tint.forEach((m) => m.color.set(color));
  return built;
}
