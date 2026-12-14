#!/usr/bin/env node
/**
 * Makes the Holodeck's share-link key pair (ECDSA P-256), for Natan to run once before going live:
 *
 *   node scripts/holodeck-share-key.mjs [--public <file>] [--private <file>] [--force]
 *
 * The public half goes to web/public/holodeck/share-key.json (commit it: the page checks every #s= link against it,
 * without the API). The private half goes to a file only you can read (default ~/.nimbos/holodeck-share-key, PKCS#8 in
 * base64), never to the terminal or the repo; the script prints the command that stores it in SSM as
 * HOLODECK_SHARE_KEY, then you delete the file. A new pair invalidates every link shared before it, so an existing
 * public key is only replaced with --force, and an existing private file never.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_PUBLIC = 'web/public/holodeck/share-key.json';
export const DEFAULT_PRIVATE = resolve(homedir(), '.nimbos/holodeck-share-key');

export function makeKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    pkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}

/**
 * Writes both halves; returns what to print. Throws, leaving nothing new behind, when it would overwrite a key. Both
 * writes are exclusive creates (no check-then-write race); only --force replaces the public file.
 */
export function writeKeyPair({ publicPath, privatePath, force = false }) {
  const { spki, pkcs8 } = makeKeyPair();
  mkdirSync(dirname(privatePath), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(privatePath, pkcs8, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`${privatePath} exists: store it in SSM and delete it, or choose another --private`);
    throw e;
  }
  try {
    mkdirSync(dirname(publicPath), { recursive: true });
    writeFileSync(publicPath, `${JSON.stringify({ alg: 'ES256', spki }, null, 2)}\n`, { flag: force ? 'w' : 'wx' });
  } catch (e) {
    rmSync(privatePath, { force: true }); // half a pair is worse than none: a rerun would offer it for SSM
    if (e.code === 'EEXIST') throw new Error(`${publicPath} exists: a new pair breaks every link shared so far; rerun with --force to rotate`);
    throw e;
  }
  // A rotation replaces the parameter; the file goes only once SSM holds it.
  const put = `aws ssm put-parameter --name $P/HOLODECK_SHARE_KEY --type SecureString --value "file://${privatePath}"${force ? ' --overwrite' : ''}`;
  return [
    `Public key:  ${publicPath} (commit it)`,
    `Private key: ${privatePath} (only you can read it)`,
    '',
    'Store the private key in SSM; the file is deleted only if that worked:',
    '  export AWS_REGION=sa-east-1 P=/nimbos/api',
    `  ${put} && rm ${privatePath}`,
    '',
    'Then commit the public key and redeploy (SnapStart captures the parameter in the snapshot).',
  ].join('\n');
}

function args(argv) {
  const o = { publicPath: resolve(root, DEFAULT_PUBLIC), privatePath: DEFAULT_PRIVATE, force: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--public') o.publicPath = resolve(argv[++i]);
    else if (argv[i] === '--private') o.privatePath = resolve(argv[++i]);
    else if (argv[i] === '--force') o.force = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(writeKeyPair(args(process.argv.slice(2))));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
