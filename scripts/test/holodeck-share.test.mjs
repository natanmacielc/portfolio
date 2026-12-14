import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { sceneValidator } from '../../web/src/lib/holodeck/validate.ts';
import { MAX_SHARE, sceneFromHash, shareHash } from '../../web/src/lib/holodeck/share.ts';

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

test('a share link round-trips a scene and needs nothing else', () => {
  const hash = shareHash(scenes[0]);
  assert.match(hash, /^#s=[A-Za-z0-9_-]+$/);
  assert.deepEqual(sceneFromHash(hash, mine), scenes[0]);
  const full = { ...scenes[0], objects: Array.from({ length: 60 }, (_, i) => ({ ...scenes[0].objects[0], id: `server_rack-${i + 1}`, color: '#a1b2c3' })) };
  assert.ok(shareHash(full).length <= MAX_SHARE, `a full scene fits: ${shareHash(full).length} characters`);
});

test('a share link that is not a valid scene shows nothing', () => {
  const encode = (text) => '#s=' + Buffer.from(text, 'utf8').toString('base64url');
  for (const hash of [
    '', '#', '#s=', '#x=abc', '#s=%%%', '#s=abc def', '#s=' + 'A'.repeat(MAX_SHARE),
    encode('not json'), encode('[]'), encode('{"version":2,"objects":[],"light":{"time":"day"},"camera":{"preset":"wide"}}'),
    encode(JSON.stringify({ ...scenes[0], note: '<script>alert(1)</script>' })),
    encode('{"__proto__":{"x":1},"version":1,"objects":[],"light":{"time":"day"},"camera":{"preset":"wide"}}'),
    '#s=' + Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url'),
  ]) assert.equal(sceneFromHash(hash, mine), null, hash.slice(0, 40));
});
