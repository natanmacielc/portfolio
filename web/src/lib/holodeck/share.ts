// Share links, in the URL fragment so no server ever sees them and opening one makes no API call.
//   #r=<id>              a recorded run from replays.json (the bundle is the trusted copy)
//   #s=<scene>.<sig>     a scene the API built: base64url JSON plus its ECDSA P-256 / SHA-256 signature (IEEE P1363,
//                        64 bytes), made by api/.../ShareLinks.java with HOLODECK_SHARE_KEY
// The signature is checked against /holodeck/share-key.json, the public half: a link that verifies is labelled as built
// by the Holodeck, any other one "not verified". Either way the scene must pass the scene schema, or nothing is drawn;
// a scene carries no text, so a crafted link can only show objects from the catalogue, labelled as unverified.
// Only the scene travels: never the request or the narration.
import type { Scene } from './scene';

/** Longest fragment accepted. A full 60-object scene is about 10 000 characters encoded, plus 87 for the signature. */
export const MAX_SHARE = 20_000;
export const SHARE_KEY_URL = '/holodeck/share-key.json';
const SIGNED = '#s=';
const REPLAY = '#r=';
const REPLAY_ID = /^[a-z0-9-]{1,40}$/;
// The scene, then an optional signature (64 bytes are 86 characters of unpadded base64url; other lengths don't verify).
const LINK = /^([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]{1,200}))?$/;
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
 * What a #s= fragment opened to. A scene that passes the schema is always shown; `verified` says whether its signature
 * checked out against the key, and the page labels it "not verified" when it didn't (no key, the old unsigned format,
 * changed, signed by another key). Nothing is drawn when there is no valid scene: `scene` when the link holds none,
 * `old` when it is signed but today's schema rejects it (made by an older version, not forged).
 */
export type Opened = { ok: true; scene: Scene; verified: boolean } | { ok: false; reason: 'scene' | 'old' };

/**
 * Opens a #s= fragment: its signature against `key` (null when the key could not be loaded), then `valid` (a
 * sceneValidator for scene.schema.json).
 */
export async function sceneFromHash(hash: string, key: CryptoKey | null, valid: (value: unknown) => Scene | null,
                                    subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle): Promise<Opened> {
  const none = { ok: false, reason: 'scene' } as const;
  if (!hash.startsWith(SIGNED) || hash.length > MAX_SHARE) return none;
  const m = LINK.exec(hash.slice(SIGNED.length));
  if (!m) return none;
  let bytes: Uint8Array<ArrayBuffer>;
  let sig: Uint8Array<ArrayBuffer> | null = null;
  try {
    bytes = fromBase64(m[1]);
  } catch {
    return none;
  }
  try {
    if (m[2]) sig = fromBase64(m[2]);
  } catch {
    // a broken signature is just no signature: the scene may still be shown, as not verified
  }
  const verified = !!(key && subtle && sig?.length === 64)
    && await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key!, sig!, bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return verified ? { ok: false, reason: 'old' } : none;
  }
  // A validator error (a schema keyword it can't check) is a bug: let it surface.
  const scene = valid(parsed);
  if (!scene) return verified ? { ok: false, reason: 'old' } : none;
  return { ok: true, scene, verified };
}
