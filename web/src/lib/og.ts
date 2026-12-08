/** Build-time Open Graph images (1200×630) rendered with Satori → resvg. */
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { BAYER8 } from './fx/loop';

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => readFile(require.resolve(`${pkg}/files/${file}`));
let fonts: Promise<{ name: string; data: Buffer; weight: 400 | 500 | 700; style: 'normal' }[]> | null = null;
const loadFonts = () => (fonts ??= Promise.all([
  font('@fontsource/space-grotesk', 'space-grotesk-latin-700-normal.woff').then((data) => ({ name: 'Display', data, weight: 700 as const, style: 'normal' as const })),
  font('@fontsource/space-grotesk', 'space-grotesk-latin-400-normal.woff').then((data) => ({ name: 'Display', data, weight: 400 as const, style: 'normal' as const })),
  font('@fontsource/jetbrains-mono', 'jetbrains-mono-latin-500-normal.woff').then((data) => ({ name: 'Mono', data, weight: 500 as const, style: 'normal' as const })),
]));

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node =>
  ({ type, props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children } });

/** Ordered-dither gradient as an SVG data URI: green cells fading out to the left. */
function ditherSvg(seed: string, w = 480, hgt = 630, cell = 10) {
  let s = 0; for (const c of seed) s = (s * 31 + c.charCodeAt(0)) >>> 0;
  const cols = w / cell, rows = hgt / cell; let rects = '';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const nx = x / cols, ny = y / rows;
    const wave = 0.5 + 0.5 * Math.sin(ny * 6 + (s % 628) / 100 + nx * 3);
    const v = Math.pow(nx, 1.5) * 0.8 * (0.35 + 0.65 * wave);
    if (v > (BAYER8[(y % 8) * 8 + (x % 8)] + 0.5) / 64) rects += `<rect x="${x * cell}" y="${y * cell}" width="${cell - 2}" height="${cell - 2}"/>`;
  }
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><g fill="#00ff41">${rects}</g></svg>`).toString('base64')}`;
}

/** The site mark (public/favicon.svg) as a data URI, so OG images carry the same "N_" as the tab. */
let mark: Promise<string> | null = null;
const loadMark = () => (mark ??= readFile(`${process.cwd()}/public/favicon.svg`).then((b) => `data:image/svg+xml;base64,${b.toString('base64')}`));

export async function renderOg({ kicker, title, description, seed }: { kicker: string; title: string; description?: string; seed: string }) {
  const size = title.length > 60 ? 54 : title.length > 36 ? 64 : 84;
  const tree = h('div', { width: 1200, height: 630, background: '#000000', color: '#f2f7f1', position: 'relative', fontFamily: 'Display' },
    { type: 'img', props: { src: ditherSvg(seed), width: 480, height: 630, style: { position: 'absolute', right: 0, top: 0, opacity: 0.85 } } },
    h('div', { position: 'absolute', top: 0, left: 0, width: 1200, height: 630, backgroundImage: 'linear-gradient(90deg, #000 50%, rgba(0,0,0,0.55) 78%, rgba(0,0,0,0) 100%)' }),
    h('div', { flexDirection: 'column', justifyContent: 'space-between', position: 'absolute', top: 64, left: 72, width: 1056, height: 502 },
      h('div', { alignItems: 'center', gap: 16, fontFamily: 'Mono', fontSize: 22, color: '#00ff41', letterSpacing: 2 },
        { type: 'img', props: { src: await loadMark(), width: 34, height: 34 } }, kicker.toUpperCase()),
      h('div', { flexDirection: 'column', gap: 24, maxWidth: 690 },
        h('div', { fontSize: size, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2 }, title),
        ...(description ? [h('div', { fontSize: 28, color: 'rgba(242,247,241,0.72)', lineHeight: 1.35 }, description.length > 118 ? description.slice(0, 115).replace(/\s+\S*$/, '') + '…' : description)] : [])),
      h('div', { justifyContent: 'space-between', fontFamily: 'Mono', fontSize: 20, color: 'rgba(242,247,241,0.5)', letterSpacing: 1 },
        h('div', { gap: 10 }, h('div', { color: '#00ff41' }, '>_'), 'NATAN CAVALCANTI · NIMBOS.SOLUTIONS'), h('div', { color: '#00ff41', background: '#000', padding: '6px 12px', border: '1px solid rgba(0,255,65,0.4)' }, 'AI · CLOUD · JAVA'))));
  const svg = await satori(tree as never, { width: 1200, height: 630, fonts: await loadFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}
