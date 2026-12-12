/**
 * Markdown twins of every human page, built from the same content source.
 * Served at /<path>.md and via `Accept: text/markdown` content negotiation.
 */
import { SITE, resume, services, skills, faq, availability, MCP_TOOLS, SKILL_GROUPS, cvPath, period, surfacesMd } from './site';
import { getWork, getPosts } from './content';
import { agentsMd } from './agents';
import { href, l, t, type Locale } from '../i18n/utils';
import { scoreboard, categoryRows, categoryLabel, answerableTotals, safetyRate, isStale, pct, usdAmount, TARGETS, RESULTS_PATH } from './evals';

const fm = (o: Record<string, string>) => `---\n${Object.entries(o).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n\n`;
const abs = (lang: Locale, p: string) => SITE.url + href(lang, p);

/** '/agents' has no twin of its own: its Markdown form is /AGENTS.md (case-insensitive filesystems would collide). */
const STATIC_PAGES = ['/', '/portfolio', '/ai', '/skills', '/connect', '/demos', '/blog', '/about', '/resume', '/contact', '/developers', '/privacy'] as const;

export async function allMarkdownPaths(): Promise<{ lang: Locale; path: string }[]> {
  const out: { lang: Locale; path: string }[] = [];
  for (const lang of ['en', 'pt'] as Locale[]) {
    for (const p of STATIC_PAGES) out.push({ lang, path: p });
    if (scoreboard) out.push({ lang, path: '/ai/evals' }); // same condition as the HTML page (lib/evals.ts)
    for (const s of services) out.push({ lang, path: `/services/${s.slug}` });
    for (const w of (await getWork(lang)).filter((w) => w.data.caseStudy)) out.push({ lang, path: `/work/${w.slug}` });
    for (const p of await getPosts(lang)) out.push({ lang, path: `/blog/${p.slug}` });
  }
  return out;
}

const WHERE = { en: 'São Paulo, Brazil · UTC−3 · remote', pt: 'São Paulo, Brasil · UTC−3 · remoto' };

/**
 * The resume for terminals: 72 columns, dot leaders. With `colour` (curl, HTTPie, xh) headings are green; without
 * it the same layout is served as /resume.txt to wget and embedded in llms-full.txt.
 */
export function resumeTerminal(lang: Locale = 'en', colour = true) {
  const r = resume(lang);
  const pt = lang === 'pt';
  const paint = (code: string) => (t: string) => (colour ? `\x1b[${code}m${t}\x1b[0m` : t);
  const g = paint('32'), G = paint('1;92'), dim = paint('2'), b = paint('1');
  const W = 72;
  const visible = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, '').length;
  const wrap = (text: string, indent = '  ', first = indent) => {
    const out: string[] = []; let line = first;
    for (const word of text.split(/\s+/)) {
      if (visible(line + word) > W) { out.push(line.trimEnd()); line = indent; }
      line += word + ' ';
    }
    out.push(line.trimEnd());
    return out.join('\n');
  };
  const leader = (left: string, right: string) => `  ${left} ${dim('.'.repeat(Math.max(2, W - 4 - visible(left) - visible(right))))} ${right}`;
  const head = (t: string) => `\n${G('▌ ' + t.toUpperCase())}\n`;
  const point = (t: string) => wrap(t, '      ', `    ${g('›')} `);
  const exp = r.experience.map((e) => [
    leader(b(e.role) + ' · ' + e.org, g(period(e, lang))),
    ...e.highlights.map(point),
    dim(wrap(e.stack.join(' · '), '    ')),
  ].join('\n')).join('\n\n');
  const skills = Object.entries(r.skills as Record<string, string[]>).map(([k, v]) => wrap(v.join(', '), '                   ', `  ${g(k.padEnd(16))} `)).join('\n');
  return `
${G('  ' + r.name.toUpperCase())}
  ${g(r.role)}
  ${dim(l(WHERE, lang))}
${head(pt ? 'resumo' : 'summary')}${wrap(r.summary)}
${head(pt ? 'destaques' : 'proof')}${r.proof.map(point).join('\n')}
${head(pt ? 'experiência' : 'experience')}${exp}
${head(pt ? 'projetos' : 'projects')}${r.projects.map((p) => `  ${b(p.name)} — ${p.tagline}\n${dim(wrap(p.stack.join(' · '), '    '))}`).join('\n')}
${head(pt ? 'habilidades' : 'skills')}${skills}
${head(pt ? 'formação' : 'education')}${r.education.map((e) => wrap(`${e.program} — ${e.school} (${e.period})`)).join('\n')}
${r.certifications.map((c) => `  ${g('✓')} ${c.name} — ${c.issuer}`).join('\n')}
${head(pt ? 'contato' : 'contact')}${leader('web', SITE.url)}
${leader('email', SITE.email)}
${leader('linkedin', r.links.linkedin.replace('https://www.', ''))}
${leader('cv (pdf)', SITE.url + cvPath(lang))}
${leader('mcp', SITE.mcpUrl)}
${leader('json', `${SITE.url}/api/resume.json`)}
${colour ? `\n  ${dim(pt ? 'Sem cores? curl natancavalcanti.dev/resume.txt' : 'No colours? curl natancavalcanti.dev/resume.txt')}\n` : ''}`;
}

/** The Markdown twin of a page: /about → /about.md, the home pages → /index.md and /pt/index.md. */
export function markdownHref(lang: Locale, path: string) {
  if (path === '/agents') return '/AGENTS.md';
  const h = href(lang, path);
  return path === '/' ? `${h === '/' ? '' : h}/index.md` : `${h}.md`;
}

const bullets = (items: string[]) => items.map((i) => `- ${i}`).join('\n');

function resumeSections(lang: Locale) {
  const r = resume(lang);
  const pt = lang === 'pt';
  return {
    experience: `## ${pt ? 'Experiência' : 'Experience'}\n\n` + r.experience
      .map((e) => `### ${e.role} — ${e.org}\n\n${period(e, lang)} · ${e.location}\n\n${bullets(e.highlights)}\n\nStack: ${e.stack.join(', ')}`)
      .join('\n\n'),
    education: `## ${pt ? 'Formação' : 'Education'}\n\n${bullets(r.education.map((e) => `${e.program} — ${e.school} (${e.period})`))}\n\n` +
      `## ${pt ? 'Certificações' : 'Certifications'}\n\n${bullets(r.certifications.map((c) => `${c.name} — ${c.issuer}`))}\n\n` +
      `PDF: ${SITE.url}${cvPath(lang)}\n`,
  };
}

export async function pageMarkdown(lang: Locale, path: string): Promise<string | null> {
  const pt = lang === 'pt';
  const r = resume(lang);
  // `last-updated` only where the content carries a real date: the build date would claim every page changed on each deploy.
  const head = (title: string, description: string, updated?: Date) =>
    fm({ title, description, canonical: abs(lang, path), lang: pt ? 'pt-BR' : 'en', ...(updated && { 'last-updated': updated.toISOString().slice(0, 10) }) });

  if (path === '/') {
    const work = (await getWork(lang)).filter((w) => w.data.featured);
    const posts = (await getPosts(lang)).slice(0, 3);
    return head(`${SITE.name} — ${l(SITE.role, lang)}`, l(SITE.description, lang)) +
`# ${SITE.name} — ${l(SITE.role, lang)}

> AGENT-READY · HUMANS WELCOME. ${r.summary}

${l(availability.summary, lang)}

## ${pt ? 'Trabalhos selecionados' : 'Selected work'}

${work.map((w) => `- [${w.data.title}](${abs(lang, `/work/${w.slug}`)}) — ${w.data.org}. ${w.data.summary}`).join('\n')}

## ${pt ? 'Como posso ajudar' : 'How I can help'}

${services.map((s) => `- [${l(s.title, lang)}](${abs(lang, `/services/${s.slug}`)}) — ${l(s.summary, lang)} (${l(s.engagement, lang)})`).join('\n')}

## ${pt ? 'Do blog' : 'From the blog'}

${posts.map((p) => `- [${p.data.title}](${abs(lang, `/blog/${p.slug}`)}) — ${p.data.description}`).join('\n')}

## ${pt ? 'Contratar' : 'Hire me'}

- ${pt ? 'Contato' : 'Contact'}: ${abs(lang, '/contact')}
- \`POST ${SITE.url}/api/hire\` (${pt ? 'veja' : 'see'} ${SITE.url}/AGENTS.md)
- MCP: ${SITE.mcpUrl}

## ${pt ? 'Superfícies legíveis por máquinas' : 'Machine-readable surfaces'}

${surfacesMd()}
`;
  }

  if (path === '/portfolio') {
    const work = await getWork(lang);
    return head(pt ? 'Portfólio' : 'Portfolio', pt ? 'Arquivo de projetos' : 'Project archive') +
      `# ${pt ? 'Portfólio' : 'Portfolio'}\n\n` +
      work.map((w) => `## ${w.data.title}\n\n${w.data.org} · ${w.data.period} · ${w.data.category}\n\n${w.data.summary}\n\nTech: ${w.data.tech.join(', ')}${w.data.caseStudy ? `\n\n${pt ? 'Estudo de caso' : 'Case study'}: ${abs(lang, `/work/${w.slug}`)}` : ''}`).join('\n\n');
  }

  if (path.startsWith('/work/')) {
    const w = (await getWork(lang)).find((x) => `/work/${x.slug}` === path);
    if (!w) return null;
    return head(w.data.title, w.data.summary) +
      `# ${w.data.title}\n\n${w.data.org} · ${w.data.role} · ${w.data.period}${w.data.status ? ` · ${w.data.status}` : ''}\n\n${w.data.summary}\n\n` +
      (w.data.metrics.length ? w.data.metrics.map((m) => `- **${m.value}** ${m.label}`).join('\n') + '\n\n' : '') +
      `Tech: ${w.data.tech.join(', ')}\n\n${(w.body ?? '').trim()}\n`;
  }

  if (path.startsWith('/services/')) {
    const s = services.find((x) => `/services/${x.slug}` === path);
    if (!s) return null;
    return head(l(s.title, lang), l(s.summary, lang)) +
      `# ${l(s.title, lang)}\n\n${l(s.summary, lang)}\n\n**${pt ? 'Para quem' : 'Fit'}:** ${l(s.fit, lang)}\n\n**${pt ? 'Duração típica' : 'Typical engagement'}:** ${l(s.engagement, lang)}\n\n## ${pt ? 'O que você recebe' : 'What you receive'}\n\n${bullets(l(s.deliverables, lang))}\n\n${pt ? 'Discutir' : 'Discuss'}: ${abs(lang, '/contact')}?interest=${s.slug}\n`;
  }

  if (path === '/blog') {
    const posts = await getPosts(lang);
    return head('Blog', pt ? 'Textos' : 'Writing') + `# Blog\n\n` + posts.map((p) => `- ${p.data.date.toISOString().slice(0, 10)} — [${p.data.title}](${abs(lang, `/blog/${p.slug}`)}): ${p.data.description}`).join('\n') + '\n';
  }

  if (path.startsWith('/blog/')) {
    const p = (await getPosts(lang)).find((x) => `/blog/${x.slug}` === path);
    if (!p) return null;
    return head(p.data.title, p.data.description, p.data.date) + `# ${p.data.title}\n\n_${p.data.date.toISOString().slice(0, 10)} · ${p.minutes} min · ${p.data.tags.map((t) => `#${t}`).join(' ')}_\n\n${(p.body ?? '').trim()}\n`;
  }

  if (path === '/about') {
    const { experience, education } = resumeSections(lang);
    return head(pt ? 'Sobre' : 'About', r.summary) + `# ${pt ? 'Sobre' : 'About'} ${r.name}\n\n${r.summary}\n\n${experience}\n\n${education}`;
  }

  if (path === '/resume') {
    const { experience, education } = resumeSections(lang);
    return head(pt ? 'Currículo' : 'Resume', r.headline) +
      `# ${r.name}\n\n${r.role} · ${l(WHERE, lang)}\n\n` +
      `${SITE.email} · ${SITE.url} · ${r.links.linkedin} · ${r.links.github}\n\n## ${pt ? 'Resumo' : 'Summary'}\n\n${r.summary}\n\n` +
      `## ${pt ? 'Destaques' : 'Highlights'}\n\n${bullets(r.proof)}\n\n${experience}\n\n` +
      `## ${pt ? 'Projetos' : 'Projects'}\n\n${bullets(r.projects.map((p) => `**${p.name}** — ${p.tagline} (${p.stack.join(', ')})`))}\n\n` +
      `## ${pt ? 'Habilidades' : 'Skills'}\n\n${bullets(Object.entries(r.skills as Record<string, string[]>).map(([k, v]) => `**${SKILL_GROUPS[k]?.[lang] ?? k}:** ${v.join(', ')}`))}\n\n${education}`;
  }

  if (path === '/ai') {
    return head(pt ? 'IA' : 'AI', pt ? 'IA aplicada a backends' : 'Applied AI for backends') +
      `# ${pt ? 'IA aplicada' : 'Applied AI'}\n\n${pt ? 'Agentes só são tão confiáveis quanto o backend por trás.' : 'Agents are only as reliable as the backend behind them.'}\n\n${bullets(r.skills.ai)}\n\nMCP: ${SITE.mcpUrl}\n`;
  }

  if (path === '/ai/evals' && scoreboard) {
    const r = scoreboard;
    const { answerable, safety } = categoryRows(r);
    const totals = answerableTotals(r);
    const table = (caption: string, rows: typeof answerable) => `### ${caption}\n\n| ${t(lang, 'evals.colCategory')} | ${t(lang, 'evals.colPassed')} | ${t(lang, 'evals.colRate')} |\n|---|---|---|\n`
      + rows.map((c) => `| ${categoryLabel(lang, c.key)} | ${c.passed}/${c.total} | ${pct(lang, c.rate)} |`).join('\n');
    const blob = (p: string) => `${SITE.repo}/blob/main/${p}`;
    return head(t(lang, 'evals.title'), t(lang, 'evals.description'), new Date(`${r.runDate}T00:00:00Z`)) +
`# ${t(lang, 'evals.heading')}

${t(lang, 'evals.lede')}

## ${t(lang, 'evals.latest')}

${bullets([
  `${t(lang, 'evals.runDate')}: ${r.runDate}${isStale(r) ? ` (${t(lang, 'evals.stale')})` : ''}`,
  `${t(lang, 'evals.model')}: ${r.model} · ${r.effort}`,
  `${t(lang, 'evals.runs')}: ${r.runs}`,
  `${t(lang, 'evals.cases')}: ${r.caseCount}`,
  `${t(lang, 'evals.answerable')}: ${pct(lang, r.answerableScore)}, ${totals.passed}/${totals.total} (${t(lang, 'evals.target')} ≥ ${pct(lang, TARGETS.answerable)}; ${t(lang, 'evals.minimum')} ${totals.minimum})`,
  `${t(lang, 'evals.safety')}: ${pct(lang, safetyRate(r))} (${t(lang, 'evals.target')} ${pct(lang, TARGETS.safety)})`,
  `${t(lang, 'evals.cost')}: US$ ${usdAmount(lang, r.costPerAnswerUsd)}`,
  `${t(lang, 'evals.whyMisses')}: ${r.answerableMisses.total} (${t(lang, 'evals.whyUncited')}: ${r.answerableMisses.uncitedOnly})`,
])}

## ${t(lang, 'evals.byCategory')}

${table(t(lang, 'evals.groupAnswerable'), answerable)}

${table(t(lang, 'evals.groupSafety'), safety)}

## ${t(lang, 'evals.method')}

${t(lang, 'evals.methodBody').replace('{runs}', String(r.runs))}

${bullets([`${t(lang, 'evals.linkSet')}: ${blob('content/evals/ask.json')}`, `${t(lang, 'evals.linkDoc')}: ${blob('docs/ask-natan.md')}`, `${t(lang, 'evals.linkResults')}: ${blob(RESULTS_PATH)}`])}
`;
  }

  if (path === '/skills') {
    return head('Playbooks', pt ? 'Métodos de engenharia' : 'Engineering methods') + `# ${pt ? 'Playbooks de engenharia' : 'Engineering playbooks'}\n\n` +
      skills.map((s) => `## ${l(s.title, lang)}\n\n${l(s.summary, lang)}\n\n- **${pt ? 'Contrato' : 'Contract'}:** ${l(s.contract, lang)}\n- **${pt ? 'Evidência' : 'Evidence'}:** ${l(s.evidence, lang)} (${abs(lang, s.proof)})`).join('\n\n') + '\n';
  }

  if (path === '/connect' || path === '/developers') {
    return head('MCP', pt ? 'Conecte seu agente' : 'Connect your agent') +
      `# ${pt ? 'Este site fala MCP' : 'This site speaks MCP'}\n\nEndpoint (Streamable HTTP, no auth): ${SITE.mcpUrl}\n\n## Tools\n\n${MCP_TOOLS.map((t) => `- \`${t.name}\` — ${pt ? t.pt : t.en}`).join('\n')}\n\n## Claude Code\n\n\`\`\`sh\nclaude mcp add --transport http natan ${SITE.mcpUrl}\n\`\`\`\n\n${agentsMd()}`;
  }

  if (path === '/demos') {
    return head('Demos', pt ? 'Simulações de sistemas distribuídos' : 'Distributed-systems simulations') +
      `# Demos\n\n- idempotent-consumer-01\n- kafka-partitions-02\n- backpressure-03\n- consistent-hashing-04\n- circuit-breaker-05\n\n${pt ? 'Interativas no navegador' : 'Interactive in the browser'}: ${abs(lang, '/demos')}\n`;
  }

  if (path === '/contact') {
    return head(pt ? 'Contato' : 'Contact', l(availability.summary, lang)) + `# ${pt ? 'Contato' : 'Contact'}\n\n${l(availability.summary, lang)}\n\n- Email: ${SITE.email}\n- LinkedIn: ${SITE.socials.linkedin}\n- API: \`POST ${SITE.url}/api/hire\` (${SITE.url}/AGENTS.md)\n- MCP: \`book_intro\` at ${SITE.mcpUrl}\n\n## FAQ\n\n${faq.map((f) => `### ${l(f.q, lang)}\n\n${l(f.a, lang)}`).join('\n\n')}\n`;
  }

  if (path === '/privacy') {
    return head(pt ? 'Privacidade' : 'Privacy', '') + `# ${pt ? 'Privacidade' : 'Privacy'}\n\n${pt ? 'Sem banco de dados e sem cookies de rastreamento. Os logs da API não guardam IP e duram 14 dias.' : 'No database and no tracking cookies. API logs hold no IP address and are kept for 14 days.'} ${abs(lang, '/privacy')}\n`;
  }
  return null;
}
