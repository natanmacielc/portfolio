// Share links: the whole scene travels in the URL fragment (#s=<base64url JSON>), so opening one needs no API call
// and no server ever sees it. Only the scene goes in: no prompt, no narration, nothing a visitor typed. A link is
// untrusted input, so it is size-capped and checked against the scene schema before anything renders it.
import type { Scene } from './scene';

/** Longest fragment accepted. A full 60-object scene is about 10 000 characters encoded. */
export const MAX_SHARE = 16_000;
const PREFIX = '#s=';

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The fragment for `scene`, starting with #s=. */
export const shareHash = (scene: Scene): string => PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(scene)));

/**
 * The scene in a fragment, or null when there is none, it is too long, it doesn't decode, or `valid` rejects it.
 * `valid` is a sceneValidator for scene.schema.json.
 */
export function sceneFromHash(hash: string, valid: (value: unknown) => Scene | null): Scene | null {
  if (!hash.startsWith(PREFIX) || hash.length > MAX_SHARE) return null;
  const body = hash.slice(PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(body)));
  } catch {
    return null; // not base64url, not UTF-8 or not JSON: just a bad link
  }
  return valid(parsed); // a validator error (a schema keyword it can't check) is a bug: let it surface
}
