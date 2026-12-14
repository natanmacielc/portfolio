import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { writeKeyPair } from '../holodeck-share-key.mjs';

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
  assert.match(out, /aws ssm put-parameter --name \$P\/HOLODECK_SHARE_KEY --type SecureString --value "file:\/\//);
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
  writeKeyPair({ publicPath, privatePath, force: true });
  assert.notEqual(readFileSync(publicPath, 'utf8'), first);
});
