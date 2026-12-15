// The live Holodeck client: a session, then per turn POST /api/holodeck/turn and up to two POST /api/holodeck/look,
// all Server-Sent Events read with fetch (same origin; the CSP allows only connect-src 'self'). The API is the only
// writer of scenes: steps are applied here only to show them as they stream, and the `look` and `done` events carry
// the authoritative scene. A session's first turn is refused with code `resting` when the day's sessions are used up.
import type { Scene, SceneObject } from './scene';

export interface StepView {
  tool: string;
  ok: boolean;
  message: string;
  objects?: SceneObject[] | null;
  removed?: string[] | null;
  light?: Scene['light'] | null;
  camera?: Scene['camera'] | null;
}
export interface Done {
  turn: number; turnsLeft: number; status: string; checkScore: number | null; checkScoreAfter: number | null;
  fixed: boolean; latencyMs: number; costUsd: number; scene: Scene;
  /** Signed link to `scene` ("s=…"), null when the API has no share key. */
  share: string | null;
}
export interface Start { token: string; turnsLeft: number; expiresAt: number }

export type LiveEvent =
  | { event: 'narration'; data: { stage: string; line: string } }
  | { event: 'step'; data: { stage: string; step: StepView } }
  | { event: 'look'; data: { stage: string; scene: Scene } }
  | { event: 'check'; data: { stage: string; score: number; missing: string[]; wrong: string[] } }
  | { event: 'done'; data: Done }
  | { event: 'error'; data: { code: string; detail: string } };

/** A request the API refused before streaming (problem+json `code`, or the HTTP status when there is none). */
export class Refused extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

/** `scene` with one streamed step applied: changed objects replaced or added, removed ones dropped, light and camera set. */
export function applyStep(scene: Scene, step: StepView): Scene {
  if (!step.ok) return scene;
  const changed = new Map((step.objects ?? []).map((o) => [o.id, o]));
  const removed = new Set(step.removed ?? []);
  const objects = scene.objects.filter((o) => !removed.has(o.id)).map((o) => changed.get(o.id) ?? o);
  for (const [id, o] of changed) if (!objects.some((x) => x.id === id)) objects.push(o);
  return { ...scene, objects, light: step.light ?? scene.light, camera: step.camera ?? scene.camera };
}

/** Splits a Server-Sent Events text stream into events with JSON data. */
export async function* events(body: NonNullable<Response['body']>): AsyncGenerator<LiveEvent> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value.replace(/\r\n/g, '\n');
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5);
      }
      if (data) yield { event, data: JSON.parse(data) } as LiveEvent;
    }
  }
}

// `signal` cancels the request and its stream, e.g. when the visitor leaves the page. The API still finishes a stage
// it has started (so its cost is logged); what a cancel saves is every request the page would have sent next.
async function post(path: string, body: unknown, stream: boolean, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: stream ? 'text/event-stream' : 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const code = await res.json().then((p) => (typeof p?.code === 'string' ? p.code : ''), () => '');
    throw new Refused(res.status, code || String(res.status));
  }
  return res;
}

export const startSession = async (signal?: AbortSignal): Promise<Start> =>
  (await post('/api/holodeck/session', {}, false, signal)).json();

export async function* turn(token: string, request: string, signal?: AbortSignal): AsyncGenerator<LiveEvent> {
  const res = await post('/api/holodeck/turn', { token, request }, true, signal);
  if (res.body) yield* events(res.body);
}

export async function* look(token: string, request: string, image: string, signal?: AbortSignal): AsyncGenerator<LiveEvent> {
  const res = await post('/api/holodeck/look', { token, request, image }, true, signal);
  if (res.body) yield* events(res.body);
}
