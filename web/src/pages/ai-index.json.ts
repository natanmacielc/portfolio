import type { APIRoute } from 'astro';
import { SITE, resume, services, skills } from '../lib/site';
import { getWork, getPosts } from '../lib/content';
import { markdownHref } from '../lib/markdown';
import { json } from '../lib/http';

const page = (type: string, path: string, title: string, summary: string, extra = {}) =>
  ({ type, title, url: SITE.url + path, markdown: SITE.url + markdownHref('en', path), summary, ...extra });

export const GET: APIRoute = async () => {
  const r = resume('en');
  return json({
    version: '1.0',
    site: SITE.url,
    entity: { type: 'Person', name: SITE.name, role: r.role, location: 'São Paulo, Brazil', sameAs: [SITE.socials.github, SITE.socials.linkedin] },
    summary: r.summary,
    languages: ['en', 'pt-BR'],
    interfaces: { mcp: SITE.mcpUrl, openapi: `${SITE.url}/openapi.json`, resume: `${SITE.url}/api/resume.json`, agents: `${SITE.url}/AGENTS.md`, llms: `${SITE.url}/llms.txt` },
    pages: [
      ...(await getWork('en')).filter((w) => w.data.caseStudy).map((w) => page('case-study', `/work/${w.slug}`, w.data.title, w.data.summary)),
      ...services.map((s) => page('service', `/services/${s.slug}`, s.title.en, s.summary.en)),
      ...(await getPosts('en')).map((p) => page('article', `/blog/${p.slug}`, p.data.title, p.data.description, { date: p.data.date.toISOString().slice(0, 10) })),
    ],
    playbooks: skills.map((s) => ({ slug: s.slug, title: s.title.en, contract: s.contract.en })),
  });
};
