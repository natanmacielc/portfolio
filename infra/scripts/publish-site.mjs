#!/usr/bin/env node
// Uploads web/dist to the site bucket and invalidates CloudFront. Run after `cdk deploy` (it reads the stack outputs).
//   - Hashed assets (_astro/*): cached for a year, immutable, never deleted (open tabs may still need them).
//   - Everything else: browsers revalidate (max-age=0), CloudFront keeps it until the invalidation below (s-maxage).
//   - Content types S3 can't guess from the extension are set explicitly.
// Needs the AWS CLI v2 and credentials for the account (locally, or the GitHub OIDC role in CI).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { UPLOAD_TYPES } from './content-types.mjs';

const cdk = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8')).context;
const region = process.env.AWS_REGION ?? cdk.region;
const dist = new URL('../../web/dist/', import.meta.url).pathname;
if (!existsSync(`${dist}index.html`)) throw new Error('web/dist is missing: run `npm run build` first');

const aws = (...args) => execFileSync('aws', [...args, '--region', region], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const outputs = Object.fromEntries(JSON.parse(aws('cloudformation', 'describe-stacks', '--stack-name', 'Nimbos-Site', '--output', 'json'))
  .Stacks[0].Outputs.map((o) => [o.OutputKey, o.OutputValue]));
const bucket = `s3://${outputs.BucketName}`;

const PAGES = 'public, max-age=0, s-maxage=31536000, must-revalidate';
const ASSETS = 'public, max-age=31536000, immutable';
const run = (...args) => { console.log(`aws ${args.join(' ')}`); aws(...args, '--only-show-errors'); };

run('s3', 'sync', `${dist}_astro`, `${bucket}/_astro`, '--cache-control', ASSETS);
run('s3', 'sync', dist, bucket, '--delete', '--exclude', '_astro/*', '--cache-control', PAGES);
for (const [include, type] of UPLOAD_TYPES) {
  run('s3', 'cp', dist, bucket, '--recursive', '--exclude', '*', '--include', include, '--content-type', type, '--cache-control', PAGES);
}

// One "/*" path counts as one invalidation; 1,000 paths a month are free.
run('cloudfront', 'create-invalidation', '--distribution-id', outputs.DistributionId, '--paths', '/*');
console.log(`published ${dist} → ${bucket}`);
