import type { APIRoute, GetStaticPaths } from 'astro';
import { allMarkdownPaths, pageMarkdown } from '../../lib/markdown';
import { ogImagePath } from '../../lib/seo';
import { renderOg } from '../../lib/og';
import { SITE } from '../../lib/site';
import { evalResults } from '../../lib/evals';
import { t, type Locale } from '../../i18n/utils';

const SECTION: Record<string, [string, string]> = {
  portfolio: ['Portfolio', 'Portfólio'], ai: ['AI', 'IA'], skills: ['Skills', 'Habilidades'], connect: ['Connect', 'Conectar'],
  demos: ['Demos', 'Demos'], blog: ['Blog', 'Blog'], about: ['About', 'Sobre'], resume: ['Resume', 'Currículo'],
  contact: ['Contact', 'Contato'], developers: ['Developers', 'Desenvolvedores'], privacy: ['Privacy', 'Privacidade'],
  services: ['Services', 'Serviços'], work: ['Case study', 'Estudo de caso'], agents: ['For agents', 'Para agentes'], docs: ['Docs', 'Docs'],
};

const meta = (md: string, key: string) => md.match(new RegExp(`^${key}: (".*")$`, 'm'))?.[1];

export const getStaticPaths: GetStaticPaths = async () => {
  const pages = [...(await allMarkdownPaths()), ...(['en', 'pt'] as Locale[]).flatMap((lang) => [{ lang, path: '/agents' }, { lang, path: '/docs/api' }, ...(evalResults ? [{ lang, path: '/ai/evals' }] : [])])];
  return Promise.all(pages.map(async ({ lang, path }) => {
    const md = (await pageMarkdown(lang, path)) ?? '';
    const pt = lang === 'pt';
    let title = meta(md, 'title') ? JSON.parse(meta(md, 'title')!) : '';
    let description = meta(md, 'description') ? JSON.parse(meta(md, 'description')!) : '';
    if (path === '/agents') { title = pt ? 'Para agentes de IA' : 'For AI agents'; description = pt ? 'Contrate pelo MCP ou pela API.' : 'Hire over MCP or the API.'; }
    if (path === '/docs/api') { title = 'API Docs'; description = 'OpenAPI 3.1 reference.'; }
    if (path === '/ai/evals') { title = t(lang, 'evals.heading'); description = t(lang, 'evals.description'); }
    if (path === '/') { title = t(lang, 'hero.title'); description = SITE.role[lang]; }
    const key = path.split('/')[1];
    const section = path === '/' ? SITE.name : (SECTION[key]?.[pt ? 1 : 0] ?? key);
    return { params: { slug: ogImagePath(lang, path).slice('/og/'.length, -'.png'.length) }, props: { kicker: section, title, description, seed: `${lang}${path}` } };
  }));
};

export const GET: APIRoute = async ({ props }) =>
  new Response(new Uint8Array(await renderOg(props as Parameters<typeof renderOg>[0])), { headers: { 'content-type': 'image/png' } });
