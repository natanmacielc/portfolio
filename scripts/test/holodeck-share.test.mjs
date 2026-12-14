import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { sceneValidator } from '../../web/src/lib/holodeck/validate.ts';
import {
  MAX_SHARE, importShareKey, isShareHash, replayHash, replayIdFromHash, sceneFromHash, signedHash,
} from '../../web/src/lib/holodeck/share.ts';

const read = (p) => JSON.parse(readFileSync(new URL(`../../content/holodeck/${p}`, import.meta.url), 'utf8'));
const schema = read('scene.schema.json');
const ajv = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const mine = sceneValidator(schema);
const scenes = read('replays.json').replays.flatMap((r) => (r.fix ? [r.before, r.fix.after] : [r.before]));

/** Every way to break one value: wrong types, out-of-range numbers, unknown enum values, an extra or missing key. */
function* breaks(value, path = []) {
  for (const bad of [null, true, 'x', -11, 11, 1.5, 0.1, 999, -999, [], {}, '#12345g', 'tree-1000', 'Tree-1']) yield [path, bad];
  if (Array.isArray(value)) {
    yield [path, [...value, ...Array(61).fill(value[0] ?? {})]];
    for (const [i, v] of value.entries()) yield* breaks(v, [...path, i]);
  } else if (value && typeof value === 'object') {
    yield [path, { ...value, extra: 1 }];
    for (const k of Object.keys(value)) {
      const { [k]: _gone, ...rest } = value;
      yield [path, rest];
      yield* breaks(value[k], [...path, k]);
    }
  }
}

const set = (root, path, v) => {
  if (!path.length) return v;
  const copy = structuredClone(root);
  path.slice(0, -1).reduce((n, k) => n[k], copy)[path.at(-1)] = v;
  return copy;
};

test('accepts every recorded replay scene, as Ajv does', () => {
  assert.ok(scenes.length >= 5);
  for (const s of scenes) {
    assert.equal(ajv(s), true);
    assert.equal(mine(s), s);
  }
});

test('agrees with Ajv on thousands of broken scenes', () => {
  let cases = 0;
  let rejected = 0;
  for (const s of scenes.slice(0, 3)) {
    for (const [path, bad] of breaks(s)) {
      const candidate = set(s, path, bad);
      const expected = ajv(candidate);
      assert.equal(mine(candidate) !== null, expected, `${path.join('.') || '(root)'} = ${JSON.stringify(bad)?.slice(0, 60)}`);
      cases++;
      if (!expected) rejected++;
    }
  }
  assert.ok(cases > 2000 && rejected > 1000, `${cases} cases, ${rejected} rejected`);
});

test('refuses a schema keyword it does not understand instead of skipping it', () => {
  const strict = sceneValidator({ ...schema, properties: { ...schema.properties, version: { const: 1, multipleOf: 1 } } });
  assert.throws(() => strict(scenes[0]), /unsupported keyword multipleOf/);
});

// Signing as api/.../ShareLinks.java does: ECDSA P-256 / SHA-256, IEEE P1363 (WebCrypto's own format), over the JSON.
const { subtle } = globalThis.crypto;
const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
async function sign(text, key = pair.privateKey) {
  const bytes = new TextEncoder().encode(text);
  return `#s=${b64url(bytes)}.${b64url(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes))}`;
}
const signScene = (scene) => sign(JSON.stringify(scene));

test('a link signed by the API (Java) verifies here: the browser accepts what the server signs', async () => {
  const fixture = JSON.parse(readFileSync(new URL('../../api/src/test/resources/holodeck/share-link.json', import.meta.url), 'utf8'));
  const key = await importShareKey({ alg: 'ES256', spki: fixture.spki });
  const opened = await sceneFromHash(`#${fixture.link}`, key, mine);
  assert.equal(opened.ok && opened.verified, true);
  assert.ok(opened.scene.objects.length > 0);
  assert.equal(ajv(opened.scene), true);
  assert.equal(signedHash(fixture.link), `#${fixture.link}`);
});

test('a signed link round-trips a scene as verified, and a full scene fits', async () => {
  const hash = await signScene(scenes[0]);
  assert.match(hash, /^#s=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/);
  assert.deepEqual(await sceneFromHash(hash, pair.publicKey, mine), { ok: true, scene: scenes[0], verified: true });
  const full = { ...scenes[0], objects: Array.from({ length: 60 }, (_, i) => ({ ...scenes[0].objects[0], id: `server_rack-${i + 1}`, color: '#a1b2c3' })) };
  const long = await signScene(full);
  assert.ok(long.length <= MAX_SHARE, `a full scene fits: ${long.length} characters`);
  assert.deepEqual(await sceneFromHash(long, pair.publicKey, mine), { ok: true, scene: full, verified: true });
});

test('an unsigned, re-signed or altered link still shows a valid scene, but as not verified', async () => {
  const good = await signScene(scenes[0]);
  const [body, sig] = good.slice(3).split('.');
  const other = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const swapped = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
  const empty = { ...scenes[0], objects: [] };
  for (const [name, hash, scene] of [
    ['the old unsigned format', `#s=${body}`, scenes[0]],
    ['scene changed', `#s=${b64url(new TextEncoder().encode(JSON.stringify(empty)))}.${sig}`, empty],
    ['signature changed', `#s=${body}.${swapped(sig, 10)}`, scenes[0]],
    ['short signature', `#s=${body}.${sig.slice(0, 85)}`, scenes[0]],
    ['signed by another key', await sign(JSON.stringify(scenes[0]), other.privateKey), scenes[0]],
  ]) assert.deepEqual(await sceneFromHash(hash, pair.publicKey, mine), { ok: true, scene, verified: false }, name);
  assert.deepEqual(await sceneFromHash(good, null, mine), { ok: true, scene: scenes[0], verified: false }, 'no key');
  assert.deepEqual(await sceneFromHash(good, pair.publicKey, mine, undefined), { ok: true, scene: scenes[0], verified: true });
});

test('a link without a valid scene shows nothing; a signed one is told apart as made by an older version', async () => {
  const none = { ok: false, reason: 'scene' };
  const unsigned = (text) => '#s=' + Buffer.from(text, 'utf8').toString('base64url');
  const sig = (await signScene(scenes[0])).split('.')[1];
  for (const hash of [
    '', '#', '#s=', '#x=abc', '#s=%%%', '#s=abc def', '#s=' + 'A'.repeat(MAX_SHARE), `#s=${'A'.repeat(MAX_SHARE)}.${sig}`,
    unsigned('not json'), unsigned('[]'), unsigned('{"version":2,"objects":[],"light":{"time":"day"},"camera":{"preset":"wide"}}'),
    unsigned(JSON.stringify({ ...scenes[0], note: '<script>alert(1)</script>' })),
    unsigned('{"__proto__":{"x":1},"version":1,"objects":[],"light":{"time":"day"},"camera":{"preset":"wide"}}'),
    '#s=' + Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url'),
  ]) assert.deepEqual(await sceneFromHash(hash, pair.publicKey, mine), none, hash.slice(0, 40));
  for (const text of [
    'not json', '[]', '{"version":2,"objects":[],"light":{"time":"day"},"camera":{"preset":"wide"}}',
    JSON.stringify({ ...scenes[0], note: '<script>alert(1)</script>' }),
  ]) assert.deepEqual(await sceneFromHash(await sign(text), pair.publicKey, mine), { ok: false, reason: 'old' }, text.slice(0, 40));
  const bytes = Uint8Array.from([0xff, 0xfe, 0x7b]);
  const s = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, bytes);
  assert.deepEqual(await sceneFromHash(`#s=${b64url(bytes)}.${b64url(s)}`, pair.publicKey, mine), { ok: false, reason: 'old' }, 'not UTF-8');
});

test('the key file must be an ES256 SPKI, and WebCrypto must be there', async () => {
  const spki = Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64');
  await importShareKey({ alg: 'ES256', spki });
  for (const bad of [null, {}, { alg: 'RS256', spki }, { alg: 'ES256' }, { alg: 'ES256', spki: 'AAAA' }]) {
    await assert.rejects(importShareKey(bad), JSON.stringify(bad));
  }
  await assert.rejects(importShareKey({ alg: 'ES256', spki }, null), /WebCrypto/, 'plain HTTP: no crypto.subtle');
});

test('recorded runs are shared by id', () => {
  assert.equal(replayHash('park-dawn'), '#r=park-dawn');
  assert.equal(replayIdFromHash('#r=park-dawn'), 'park-dawn');
  for (const bad of ['#r=', '#r=Park', '#r=../x', '#r=a b', `#r=${'a'.repeat(41)}`, '#s=park-dawn']) assert.equal(replayIdFromHash(bad), null, bad);
  assert.ok(isShareHash('#r=x') && isShareHash('#s=x') && !isShareHash('#top'));
  assert.equal(signedHash(null), null);
  assert.equal(signedHash('x=1'), null);
});
