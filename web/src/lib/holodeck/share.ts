// Share links, in the URL fragment so no server ever sees them and opening one makes no API call.
//   #r=<id>              a recorded run from replays.json (the bundle is the trusted copy)
//   #s=<scene>.<sig>     a scene the API built: base64url JSON plus its ECDSA P-256 / SHA-256 signature (IEEE P1363,
//                        64 bytes), made by api/.../ShareLinks.java with HOLODECK_SHARE_KEY
// A #s= link is shown only when the signature verifies against /holodeck/share-key.json, the public half, so nobody can
// put words or objects on this page by crafting a link. It is then checked against the scene schema as well, because
// a scene signed by an older API may not fit today's renderer. Only the scene travels: never the request or narration.
import type { Scene } from './scene';

/** Longest fragment accepted. A full 60-object scene is about 10 000 characters encoded, plus 87 for the signature. */
export const MAX_SHARE = 20_000;
export const SHARE_KEY_URL = '/holodeck/share-key.json';
const SIGNED = '#s=';
const REPLAY = '#r=';
const REPLAY_ID = /^[a-z0-9-]{1,40}$/;
// 64 bytes in unpadded base64url.
const LINK = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/;
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** True for a fragment this module reads (a recorded run or a signed scene). */
export const isShareHash = (hash: string): boolean => hash.startsWith(SIGNED) || hash.startsWith(REPLAY);

/** The fragment that opens recorded run `id`. */
export const replayHash = (id: string): string => REPLAY + id;

/** The recorded run a fragment names, or null. Whether it exists is the caller's question. */
export function replayIdFromHash(hash: string): string | null {
  if (!hash.startsWith(REPLAY)) return null;
  const id = hash.slice(REPLAY.length);
  return REPLAY_ID.test(id) ? id : null;
}

/** The fragment for a signed link as the API sends it ("s=…"), or null when it sent none. */
export const signedHash = (share: string | null | undefined): string | null =>
  share && share.startsWith('s=') ? `#${share}` : null;

/**
 * The verification key from share-key.json ({ alg: "ES256", spki: base64 }). Throws when the file is not that shape or
 * WebCrypto is missing (a page served over plain HTTP from another host than localhost).
 */
export async function importShareKey(json: unknown, subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle): Promise<CryptoKey> {
  if (!subtle) throw new Error('share key: WebCrypto is not available here');
  const k = json as { alg?: unknown; spki?: unknown } | null;
  if (!k || k.alg !== 'ES256' || typeof k.spki !== 'string') throw new Error('share key: expected { alg: "ES256", spki }');
  return subtle.importKey('spki', fromBase64(k.spki), ALGORITHM, false, ['verify']);
}

/**
 * What a #s= fragment opened to. `signature`: it is not a link the API signed with this key (malformed, too long,
 * changed, signed by another key, or the old unsigned format). `scene`: signed, but not a scene today's schema accepts
 * (made by an older version), so the page can say so instead of calling it forged.
 */
export type Opened = { ok: true; scene: Scene } | { ok: false; reason: 'signature' | 'scene' };

/** Opens a #s= fragment: its signature against `key`, then `valid` (a sceneValidator for scene.schema.json). */
export async function sceneFromHash(hash: string, key: CryptoKey, valid: (value: unknown) => Scene | null,
                                    subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<Opened> {
  const forged = { ok: false, reason: 'signature' } as const;
  if (!hash.startsWith(SIGNED) || hash.length > MAX_SHARE) return forged;
  const m = LINK.exec(hash.slice(SIGNED.length));
  if (!m) return forged;
  let bytes: Uint8Array<ArrayBuffer>;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64(m[1]);
    sig = fromBase64(m[2]);
  } catch {
    return forged;
  }
  if (sig.length !== 64 || !(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, bytes))) return forged;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, reason: 'scene' }; // signed but not UTF-8 JSON: not something today's API makes
  }
  // A validator error (a schema keyword it can't check) is a bug: let it surface.
  const scene = valid(parsed);
  return scene ? { ok: true, scene } : { ok: false, reason: 'scene' };
}
