import type { APIRoute } from 'astro';
import { allMarkdownPaths, pageMarkdown, resumeTerminal } from '../lib/markdown';
import { SITE } from '../lib/site';
import { text } from '../lib/http';

export const GET: APIRoute = async () => {
  const parts = [`# ${SITE.name} — full site text for LLMs\n\nGenerated from the same content as ${SITE.url}. English first, then Portuguese.\n\n## Resume\n\n\`\`\`text${resumeTerminal('en', false)}\`\`\``];
  for (const { lang, path } of await allMarkdownPaths()) {
    const md = await pageMarkdown(lang, path);
    if (md) parts.push(`\n\n<!-- ${lang} ${path} -->\n\n${md.replace(/^---[\s\S]*?---\n\n/, '')}`);
  }
  return text(parts.join('\n'));
};
