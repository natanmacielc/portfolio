// Renders a Holodeck scene graph with three.js. The stage diffs by object id, so streamed steps only add or move what
// changed. Lighting comes from the time of day, the camera from a preset framed on the scene's bounds. Under reduced
// motion nothing animates and each change is drawn once.
import {
  ACESFilmicToneMapping, Box3, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh, MeshStandardMaterial,
  PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene as ThreeScene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import type { BufferGeometry, Material, Object3D } from 'three';
import { build, type Built } from './assets';
import { ASSETS, type Scene, type SceneObject, type TimeOfDay } from './scene';

interface Sky { sky: string; ground: string; sun: string; sunI: number; hemi: number; sunPos: [number, number, number]; glass: [string, string, number] }

const SKIES: Record<TimeOfDay, Sky> = {
  day: { sky: '#9fcdf2', ground: '#7b8a6a', sun: '#fff4e0', sunI: 2.4, hemi: 1.2, sunPos: [6, 10, 7], glass: ['#bfe3ff', '#6fa8d8', 0.25] },
  dawn: { sky: '#f2b48f', ground: '#5d5650', sun: '#ffc58a', sunI: 1.5, hemi: 0.8, sunPos: [-9, 3, 5], glass: ['#f6c9a8', '#e8a070', 0.35] },
  dusk: { sky: '#7a4f86', ground: '#3d3445', sun: '#ff8a4a', sunI: 1.1, hemi: 0.6, sunPos: [9, 2.5, 4], glass: ['#9a6ca8', '#7a4f86', 0.4] },
  night: { sky: '#0a0f1f', ground: '#1a1d26', sun: '#8fa6ff', sunI: 0.6, hemi: 0.4, sunPos: [-4, 9, 5], glass: ['#0d1630', '#1a2a55', 0.5] },
};

const MAX_POINT_LIGHTS = 8;

interface Entry { key: string; obj: SceneObject; built: Built; holder: Group; emissive: MeshStandardMaterial[]; base: Map<MeshStandardMaterial, number>; flickering: boolean }

export interface StageOptions { reducedMotion?: boolean; preserveDrawingBuffer?: boolean; pixelRatio?: number }

export class Stage {
  readonly renderer: WebGLRenderer;
  private readonly three = new ThreeScene();
  private readonly camera = new PerspectiveCamera(45, 1, 0.1, 120);
  private readonly hemi = new HemisphereLight('#ffffff', '#444444', 1);
  private readonly sun = new DirectionalLight('#ffffff', 1);
  private readonly floor: Mesh;
  private readonly entries = new Map<string, Entry>();
  private readonly motion: boolean;
  private scene: Scene | null = null;
  private raf = 0;
  private t0 = 0;

  constructor(canvas: HTMLCanvasElement, opts: StageOptions = {}) {
    this.motion = !opts.reducedMotion;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: !!opts.preserveDrawingBuffer });
    this.renderer.setPixelRatio(opts.pixelRatio ?? Math.min(2, globalThis.devicePixelRatio || 1));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 40 });
    this.floor = new Mesh(new PlaneGeometry(26, 26), new MeshStandardMaterial({ color: '#8d8f8a', roughness: 0.95 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.three.add(this.hemi, this.sun, this.sun.target, this.floor);
    this.resize(canvas.width || 512, canvas.height || 512);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Shows `scene`: new ids are built, changed ones moved, missing ones removed. */
  set(scene: Scene): void {
    this.scene = scene;
    const seen = new Set<string>();
    for (const obj of scene.objects) {
      if (!(obj.asset in ASSETS)) continue; // the API never sends one; a stale replay just loses that object
      seen.add(obj.id);
      const key = `${obj.asset}|${obj.color ?? ''}`;
      let e = this.entries.get(obj.id);
      if (e && e.key !== key) { this.drop(e); e = undefined; }
      if (!e) {
        const built = build(obj.asset, obj.id, obj.color);
        const holder = new Group();
        holder.add(built.root);
        holder.name = obj.id;
        const emissive: MeshStandardMaterial[] = [];
        built.root.traverse((c) => { if (c instanceof Mesh && c.material instanceof MeshStandardMaterial && c.material.emissiveIntensity > 0 && !emissive.includes(c.material)) emissive.push(c.material); });
        e = { key, obj, built, holder, emissive, base: new Map(emissive.map((m) => [m, m.emissiveIntensity])), flickering: false };
        this.entries.set(obj.id, e);
        this.three.add(holder);
      }
      e.obj = obj;
      this.place(e, 0);
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) this.drop(e);
    this.light(scene);
    this.limitLights();
    this.frame();
    if (!this.motion || !this.raf) this.render(this.motion ? this.now() : 0);
  }

  /** Draws one frame at time t (seconds). */
  render(t: number): void {
    for (const e of this.entries.values()) {
      e.built.update?.(t, this.motion);
      this.place(e, this.motion ? t : 0);
    }
    this.renderer.render(this.three, this.camera);
  }

  start(): void {
    if (!this.motion || this.raf) return;
    this.t0 = performance.now();
    const loop = () => { this.render(this.now()); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose(): void {
    this.stop();
    for (const e of [...this.entries.values()]) this.drop(e);
    this.renderer.dispose();
    // dispose() frees three.js's buffers but leaves the WebGL context to garbage collection; browsers cap live
    // contexts per page (each shot() makes one) and drop the oldest, which can be the visible stage.
    this.renderer.forceContextLoss();
  }

  private now(): number { return (performance.now() - this.t0) / 1000; }

  private place(e: Entry, t: number): void {
    const { obj, holder } = e;
    const a = obj.animation;
    holder.position.set(obj.position.x, obj.position.y + (a === 'bob' ? 0.08 * Math.sin(t * 2.2) : 0), obj.position.z);
    holder.rotation.set(0, (obj.rotation * Math.PI) / 180 + (a === 'spin' ? t * 0.9 : 0), a === 'sway' ? 0.08 * Math.sin(t * 1.5) : 0);
    holder.scale.setScalar(obj.scale * (a === 'pulse' ? 1 + 0.06 * Math.sin(t * 3) : 1));
    // Glow is touched only while 'flicker' runs, and restored once when it stops,
    // so an asset's own glow animation (the rack LEDs) keeps working otherwise.
    if (a === 'flicker' && this.motion) {
      const k = 0.55 + 0.45 * Math.abs(Math.sin(t * 11) * Math.sin(t * 3.7 + 1));
      for (const m of e.emissive) m.emissiveIntensity = (e.base.get(m) ?? 1) * k;
      e.flickering = true;
    } else if (e.flickering) {
      for (const m of e.emissive) m.emissiveIntensity = e.base.get(m) ?? 1;
      e.flickering = false;
    }
  }

  private drop(e: Entry): void {
    this.three.remove(e.holder);
    // Every child that has buffers, not only meshes: the sparks, smoke and snow are Points, the rain LineSegments.
    // A material's dispose() leaves its texture, so the particles' shared dot stays for the next scene.
    e.holder.traverse((c) => {
      const o = c as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
      o.geometry?.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    });
    this.entries.delete(e.obj.id);
  }

  private light(scene: Scene): void {
    const sky = SKIES[scene.light.time];
    const tint = scene.light.color ? new Color(scene.light.color) : null;
    const k = scene.light.intensity ?? 1;
    const mix = (c: string) => (tint ? new Color(c).lerp(tint, 0.45) : new Color(c));
    this.three.background = mix(sky.sky);
    this.three.fog = new Fog(mix(sky.sky), 22, 55);
    this.hemi.color = mix(sky.sky);
    this.hemi.groundColor = new Color(sky.ground);
    this.hemi.intensity = sky.hemi * k;
    this.sun.color = mix(sky.sun);
    this.sun.intensity = sky.sunI * k;
    this.sun.position.set(...sky.sunPos);
    for (const e of this.entries.values()) {
      e.built.root.traverse((c) => {
        if (c instanceof Mesh && c.material instanceof MeshStandardMaterial && c.material.userData.role === 'glass') {
          c.material.color.set(sky.glass[0]);
          c.material.emissive.set(sky.glass[1]);
          c.material.emissiveIntensity = sky.glass[2];
          e.base.set(c.material, sky.glass[2]);
        }
      });
    }
  }

  /** Each point light costs a shader pass; past 8, the furthest from the centre stay dark (their glow still shows). */
  private limitLights(): void {
    const lights = [...this.entries.values()].flatMap((e) => e.built.lights.map((l) => ({ l, d: Math.hypot(e.obj.position.x, e.obj.position.z) })));
    lights.sort((a, b) => a.d - b.d).forEach(({ l }, i) => { l.visible = i < MAX_POINT_LIGHTS; });
  }

  /** Bounds of everything placed except weather, from the catalogue sizes. */
  private bounds(only?: SceneObject): Box3 {
    const box = new Box3();
    const objects = (only ? [only] : (this.scene?.objects ?? [])).filter((o) => o.asset in ASSETS && ASSETS[o.asset].kind !== 'weather');
    for (const o of objects) {
      const [w, h, d] = ASSETS[o.asset].size.map((v) => v * o.scale);
      const r = Math.max(w, d) / 2;
      box.expandByPoint(new Vector3(o.position.x - r, o.position.y, o.position.z - r));
      box.expandByPoint(new Vector3(o.position.x + r, o.position.y + h, o.position.z + r));
    }
    if (box.isEmpty()) box.set(new Vector3(-2, 0, -2), new Vector3(2, 2, 2));
    return box;
  }

  private frame(): void {
    const scene = this.scene;
    if (!scene) return;
    const target = scene.camera.target ? scene.objects.find((o) => o.id === scene.camera.target) : undefined;
    const box = this.bounds(scene.camera.preset === 'close' ? target : undefined);
    const c = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
    const span = Math.max(size.x, size.z, size.y * 1.3, 4);
    const fit = (span / 2) / Math.tan((this.camera.fov * Math.PI) / 360);
    const look = new Vector3(c.x, box.min.y + size.y * 0.35, c.z);
    switch (scene.camera.preset) {
      case 'close':
        this.camera.position.set(c.x + span * 0.25, box.min.y + size.y * 0.75 + 0.3, box.max.z + fit * 0.9 + 0.6);
        look.y = box.min.y + size.y * 0.5;
        break;
      case 'top':
        this.camera.position.set(c.x, box.max.y + fit * 1.3 + 2, c.z + 0.6);
        look.set(c.x, box.min.y, c.z);
        break;
      case 'low':
        this.camera.position.set(c.x, 0.35, box.max.z + fit * 0.8 + 1);
        look.y = box.min.y + size.y * 0.6;
        break;
      default:
        this.camera.position.set(c.x, box.min.y + size.y * 0.55 + span * 0.32 + 0.6, box.max.z + fit * 0.85 + 0.3);
    }
    this.camera.lookAt(look);
  }
}

/** Approximate decoded size of a data URL. */
const bytes = (url: string): number => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);

/**
 * One JPEG of `scene` at `size` × `size`, as a data URL, no larger than `maxBytes` (the self-check's cap). Rendered at
 * a fixed time, so the same scene always gives the same picture.
 */
export function shot(scene: Scene, size = 512, maxBytes = 100_000, t = 1.5): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const stage = new Stage(canvas, { preserveDrawingBuffer: true, pixelRatio: 1 });
  stage.resize(size, size);
  stage.set(scene);
  stage.render(t);
  let quality = 0.86;
  let url = canvas.toDataURL('image/jpeg', quality);
  while (bytes(url) > maxBytes && quality > 0.3) {
    quality -= 0.1;
    url = canvas.toDataURL('image/jpeg', quality);
  }
  stage.dispose();
  return url;
}
