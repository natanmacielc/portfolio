import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { holodeckShareKey } from '../../content/schema/checks.mjs';
import { makeKeyPair, writeKeyPair } from '../holodeck-share-key.mjs';

// Throwaway pairs in a temporary folder, deleted after the tests: no real key is made here.
const dir = mkdtempSync(join(tmpdir(), 'holodeck-share-key-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('writes a public ES256 key for the site and a private key only its owner can read', () => {
  const publicPath = join(dir, 'a/share-key.json');
  const privatePath = join(dir, 'a/private/holodeck-share-key');
  const out = writeKeyPair({ publicPath, privatePath });
  const pub = JSON.parse(readFileSync(publicPath, 'utf8'));
  assert.deepEqual(Object.keys(pub), ['alg', 'spki']);
  assert.equal(pub.alg, 'ES256');
  const pkcs8 = readFileSync(privatePath, 'utf8');
  assert.equal(statSync(privatePath).mode & 0o777, 0o600);
  assert.ok(!out.includes(pkcs8), 'the private key is never printed');
  const put = out.split('\n').find((l) => l.includes('aws ssm put-parameter'));
  assert.match(put, /--name \$P\/HOLODECK_SHARE_KEY --type SecureString --value "file:\/\/.+" && rm /, 'the file goes only after SSM has it');
  assert.ok(!put.includes('--overwrite'), 'a first key never replaces one');
  // The halves belong together, in the formats ShareLinks.java and share.ts read.
  const priv = createPrivateKey({ key: Buffer.from(pkcs8, 'base64'), format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey({ key: Buffer.from(pub.spki, 'base64'), format: 'der', type: 'spki' });
  assert.equal(priv.asymmetricKeyDetails.namedCurve, 'prime256v1');
  const data = Buffer.from('{"version":1}');
  const sig = sign('sha256', data, { key: priv, dsaEncoding: 'ieee-p1363' });
  assert.equal(sig.length, 64);
  assert.ok(verify('sha256', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig));
});

test('never overwrites a private key, and replaces a public one only with --force', () => {
  const publicPath = join(dir, 'b/share-key.json');
  const privatePath = join(dir, 'b/holodeck-share-key');
  writeKeyPair({ publicPath, privatePath });
  const first = readFileSync(publicPath, 'utf8');
  assert.throws(() => writeKeyPair({ publicPath, privatePath, force: true }), /exists/);
  rmSync(privatePath);
  assert.throws(() => writeKeyPair({ publicPath, privatePath }), /--force/);
  assert.equal(readFileSync(publicPath, 'utf8'), first);
  const out = writeKeyPair({ publicPath, privatePath, force: true });
  assert.notEqual(readFileSync(publicPath, 'utf8'), first);
  assert.match(out, /--overwrite && rm /, 'a rotation replaces the parameter');
});

test('when the public half cannot be written, no private half is left behind', () => {
  const privatePath = join(dir, 'c/holodeck-share-key');
  const blocker = join(dir, 'c/file');
  writeKeyPair({ publicPath: blocker, privatePath: join(dir, 'c/first') });
  assert.throws(() => writeKeyPair({ publicPath: join(blocker, 'share-key.json'), privatePath }));
  assert.equal(existsSync(privatePath), false);
});

test('content:check wants the public key while the Holodeck is live, and a P-256 ES256 one whenever it is there', () => {
  const { spki } = makeKeyPair();
  assert.deepEqual(holodeckShareKey(false, null), []);
  assert.match(holodeckShareKey(true, null).join(), /share-key\.json is missing/);
  assert.deepEqual(holodeckShareKey(true, { alg: 'ES256', spki }), []);
  assert.deepEqual(holodeckShareKey(false, { alg: 'ES256', spki }), []);
  const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  for (const bad of [{}, { alg: 'RS256', spki }, { alg: 'ES256', spki: 'AAAA' }, { alg: 'ES256', spki: p384 }]) {
    assert.equal(holodeckShareKey(false, bad).length, 1, JSON.stringify(bad).slice(0, 40));
  }
});
