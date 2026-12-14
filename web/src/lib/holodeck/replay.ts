// The recorded replays /holodeck opens on (content/holodeck/replays.json, from a real kill-test run) as a timeline:
// the scene grows one object at a time in the order the agent added them, then the self-check card, then the fix and
// the second look. Pure data, so the page and the tests read the same steps.
import type { Scene } from './scene';

export interface Check { score: number; missing: string[]; wrong: string[] }
export interface Replay {
  id: string;
  prompt: string;
  narration: string[];
  before: Scene;
  check: Check;
  fix: null | { narration: string[]; after: Scene; check: Check };
}
export interface ReplayFile {
  source: { kind: string; run: string; runDate: string; model: string; effort: string; passScore: number };
  /** The kill-test run's measured totals (scripts/holodeck-replay.mjs copies them from its report). */
  summary: Record<string, unknown>;
  replays: Replay[];
}

export type Card =
  | { kind: 'request'; text: string }
  | { kind: 'narration'; text: string }
  | { kind: 'built'; objects: number }
  | { kind: 'check'; stage: 'first' | 'after'; score: number; missing: string[]; wrong: string[]; pass: boolean; before?: number }
  | { kind: 'fixing' }
  | { kind: 'done'; final: number; fixed: boolean };

/** One beat of a replay: after `wait` ms, show `scene` (when set) and append `card` (when set). */
export interface Beat { wait: number; scene?: Scene; card?: Card }

const OBJECT_MS = 220;
const CARD_MS = 900;

/** `scene` with only its first `n` objects (the camera target is dropped until its object exists). */
const partial = (scene: Scene, n: number): Scene => {
  const objects = scene.objects.slice(0, n);
  const target = scene.camera.target && objects.some((o) => o.id === scene.camera.target) ? scene.camera.target : undefined;
  return { ...scene, objects, camera: target ? { ...scene.camera, target } : { preset: scene.camera.preset } };
};

/** The objects of `next` that `prev` already had (moved or changed in place) first, then the new ones one by one. */
function growInto(prev: Scene, next: Scene): Scene[] {
  const had = new Set(prev.objects.map((o) => o.id));
  const kept = next.objects.filter((o) => had.has(o.id));
  const added = next.objects.filter((o) => !had.has(o.id));
  const steps: Scene[] = [];
  for (let i = 0; i <= added.length; i++) steps.push({ ...next, objects: [...kept, ...added.slice(0, i)] });
  return steps;
}

export function timeline(r: Replay, passScore: number): Beat[] {
  const beats: Beat[] = [{ wait: 0, scene: partial(r.before, 0), card: { kind: 'request', text: r.prompt } }];
  r.narration.forEach((text, i) => beats.push({ wait: i === 0 ? 500 : CARD_MS, card: { kind: 'narration', text } }));
  for (let n = 1; n <= r.before.objects.length; n++) beats.push({ wait: OBJECT_MS, scene: partial(r.before, n) });
  beats.push({ wait: 300, scene: r.before, card: { kind: 'built', objects: r.before.objects.length } });
  const first = r.check;
  beats.push({ wait: CARD_MS, card: { kind: 'check', stage: 'first', ...first, pass: first.score >= passScore } });
  if (r.fix) {
    beats.push({ wait: CARD_MS * 1.5, card: { kind: 'fixing' } });
    r.fix.narration.forEach((text) => beats.push({ wait: CARD_MS, card: { kind: 'narration', text } }));
    for (const scene of growInto(r.before, r.fix.after)) beats.push({ wait: OBJECT_MS, scene });
    const second = r.fix.check;
    beats.push({ wait: CARD_MS, card: { kind: 'check', stage: 'after', ...second, pass: second.score >= passScore, before: first.score } });
  }
  beats.push({ wait: CARD_MS, card: { kind: 'done', final: r.fix ? r.fix.check.score : first.score, fixed: !!r.fix } });
  return beats;
}

/** The scene a replay ends on: what its poster shows and what its share link carries. */
export const finalScene = (r: Replay): Scene => r.fix?.after ?? r.before;
/** The poster picture of that scene, rendered by the kill test (web/public/holodeck/kill/). */
export const poster = (r: Replay): string => `/holodeck/kill/${r.id}-${r.fix ? 'after' : 'before'}.jpg`;

/** A shared scene, grown one object at a time like a replay, with no cards. */
export const grow = (scene: Scene): Beat[] => [
  { wait: 0, scene: partial(scene, 0) },
  ...scene.objects.map((_, i) => ({ wait: OBJECT_MS, scene: partial(scene, i + 1) })),
];
