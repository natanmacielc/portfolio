import resumeEn from '@content/profile/resume.json';
import resumePt from '@content/profile/resume.pt.json';
import availability from '@content/profile/availability.json';
import services from '@content/profile/services.json';
import faq from '@content/profile/faq.json';
import skills from '@content/profile/skills.json';
import aiWorkFile from '@content/profile/ai-work.json';
import type { Locale } from '../i18n/utils';

export const SITE = {
  url: 'https://natancavalcanti.dev',
  name: 'Natan Cavalcanti',
  /** The legal name, so searches for it (and "Natan Maciel") find this site; shown in the footer and the Person schema. */
  fullName: 'Natan Maciel Cavalcanti',
  role: { en: 'AI Engineer · Backend · Java · AWS', pt: 'Engenheiro de IA · Backend · Java · AWS' },
  description: {
    en: 'AI engineer building LLM and agent (MCP) services in Java on AWS, on 6+ years of senior backend in banking at 200M+ transactions a month.',
    pt: 'Engenheiro de IA que constrói serviços de LLM e agentes (MCP) em Java na AWS, com 6+ anos de backend sênior em bancos a 200M+ transações/mês.',
  },
  location: { en: 'São Paulo · Remote', pt: 'São Paulo · Remoto' },
  mcpUrl: 'https://natancavalcanti.dev/api/mcp',
  mcpName: 'io.github.natanmacielc/portfolio',
  repo: 'https://github.com/natanmacielc/portfolio',
  email: 'natan.macielc@gmail.com',
  /** A scheduling link (e.g. Cal.com) for a 20-minute intro call. Empty = hidden everywhere. */
  booking: '' as string,
  themeColor: '#000000',
  socials: {
    github: 'https://github.com/natanmacielc',
    linkedin: 'https://www.linkedin.com/in/natan-cavalcanti-83694520b',
    email: 'mailto:natan.macielc@gmail.com',
  },
  projects: [
    { name: 'nimbus', href: '/work/nimbus' },
    { name: '3D Portfolio', href: '/work/3d-portfolio' },
    { name: 'MCP server', href: '/connect' },
  ],
} as const;

export type Resume = typeof resumeEn;
export const resume = (lang: Locale): Resume => (lang === 'pt' ? (resumePt as Resume) : resumeEn);
export { availability, services, faq, skills };
/**
 * Ask Natan (live answers on the Claude API) is built into the site only when PUBLIC_ASK_ENABLED=true at build time.
 * CI sets it from askEnabled in infra/cdk.json, the same switch as the API's ASK_ENABLED; locally, set it in web/.env
 * together with ASK_ENABLED=true for the API.
 */
export const ASK_ENABLED = import.meta.env.PUBLIC_ASK_ENABLED === 'true';
/**
 * Live Holodeck building (/holodeck) and live control-room stats (/holodeck/control) need PUBLIC_HOLODECK_ENABLED=true at
 * build time; CI sets it from holodeckEnabled in infra/cdk.json, the API's HOLODECK_ENABLED switch. Without it, both
 * pages show the recorded kill-test run.
 */
export const HOLODECK_ENABLED = import.meta.env.PUBLIC_HOLODECK_ENABLED === 'true';
/** AI-at-work entries Natan has confirmed; unconfirmed intake entries never render. */
export const aiWork = aiWorkFile.entries.filter((e) => e.confirmed);
export type Service = (typeof services)[number];
export type Skill = (typeof skills)[number];

/** Display names for the resume's skill groups, in the order they render (AI first). */
export const SKILL_GROUPS: Record<string, { en: string; pt: string }> = {
  ai: { en: 'AI engineering', pt: 'Engenharia de IA' },
  ai_tools: { en: 'AI-native tools', pt: 'Ferramentas AI-native' },
  cloud: { en: 'Cloud', pt: 'Nuvem' },
  languages: { en: 'Languages', pt: 'Linguagens' },
  backend: { en: 'Backend', pt: 'Backend' },
  messaging: { en: 'Messaging', pt: 'Mensageria' },
  data: { en: 'Data', pt: 'Dados' },
  observability: { en: 'Observability', pt: 'Observabilidade' },
  practices: { en: 'Practices', pt: 'Práticas' },
};

export const MCP_TOOLS = [
  { name: 'get_resume', en: 'full resume: experience, skills, proof points, links', pt: 'currículo completo: experiência, habilidades, resultados, links' },
  { name: 'get_services', en: 'the three fixed-scope engagements', pt: 'os três trabalhos de escopo fechado' },
  { name: 'check_availability', en: 'current engagement status', pt: 'status atual de disponibilidade' },
  { name: 'book_intro', en: 'posts a project brief to my inbox', pt: 'envia um briefing de projeto para o meu e-mail' },
] as const;

/** Machine-readable entry points: llms.txt, AGENTS.md and the home page's Markdown twin list them from here. */
export const SURFACES = [
  ['MCP endpoint (Streamable HTTP, no auth)', '/api/mcp'],
  ['MCP server card', '/.well-known/mcp/server-card.json'],
  ['MCP registry manifest', '/.well-known/mcp/server.json'],
  ['Agent Skill', '/.well-known/agent-skills/portfolio-mcp/SKILL.md'],
  ['OpenAPI 3.1', '/openapi.json'],
  ['API catalog (RFC 9727)', '/.well-known/api-catalog'],
  ['Structured resume', '/api/resume.json'],
  ['Plain-text resume', '/resume.txt'],
  ['AGENTS.md', '/AGENTS.md'],
  ['llms.txt', '/llms.txt'],
  ['Full text for LLMs', '/llms-full.txt'],
] as const;

/** SURFACES as a Markdown list, leaving out the document that embeds it. */
export const surfacesMd = (self?: string) =>
  SURFACES.filter(([, p]) => p !== self).map(([label, p]) => `- ${label}: ${SITE.url}${p}`).join('\n');

export const cvPath = (lang: Locale) => (lang === 'pt' ? '/cv-pt.pdf' : '/cv.pdf');

export function monthYear(ym: string | null, lang: Locale) {
  if (!ym) return lang === 'pt' ? 'Atual' : 'Present';
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "Mar 2022 → Present" for a resume entry. */
export const period = (e: { start: string; end: string | null }, lang: Locale) => `${monthYear(e.start, lang)} → ${monthYear(e.end, lang)}`;
