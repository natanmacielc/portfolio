/**
 * Generates the raster icon set from public/favicon.svg (the "N_" mark: an N drawn as an event pipeline,
 * producer → consumer with a node at every hop, followed by a terminal cursor).
 *   favicon.ico (16/32/48, PNG-in-ICO) · apple-touch-icon.png (180, full-bleed) · icon-192/512.png · site.webmanifest
 * Run: npm run icons -w web
 */
import { readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

const pub = (f) => new URL(`../public/${f}`, import.meta.url);
const svg = await readFile(pub('favicon.svg'), 'utf8');
// Home-screen icons are masked by the OS, so they get a square, borderless tile.
const bleed = svg.replace(/<rect x="\.75"[^>]*\/>/, '<rect width="32" height="32" fill="url(#bg)"/>');
const png = (src, size) => Buffer.from(new Resvg(src, { fitTo: { mode: 'width', value: size } }).render().asPng());

const ico = (images) => {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e); head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
};

await writeFile(pub('favicon.ico'), ico([16, 32, 48].map((size) => ({ size, data: png(svg, size) }))));
await writeFile(pub('apple-touch-icon.png'), png(bleed, 180));
await writeFile(pub('icon-192.png'), png(bleed, 192));
await writeFile(pub('icon-512.png'), png(bleed, 512));
await writeFile(pub('site.webmanifest'), JSON.stringify({
  name: 'Natan Cavalcanti — AI Engineer',
  short_name: 'natan',
  start_url: '/',
  display: 'standalone',
  background_color: '#000000',
  theme_color: '#000000',
  // Separate "any" and "maskable" entries: a combined "any maskable" icon shows its mask padding where "any" is used.
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
  ],
}, null, 2) + '\n');
console.log('✓ favicon.ico, apple-touch-icon.png, icon-192.png, icon-512.png, site.webmanifest');
