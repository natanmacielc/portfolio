import type { APIRoute } from 'astro';
import { SITE } from '../lib/site';
import { text } from '../lib/http';
const bots = ['*', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Bingbot', 'Applebot-Extended', 'meta-externalagent'];
export const GET: APIRoute = () => text(`${bots.map((b) => `User-agent: ${b}`).join('\n')}
Allow: /
Disallow: /api/hire
Disallow: /api/subscribe
# Search and answer-engine use is welcome; model training is not licensed.
Content-Signal: ai-train=no, search=yes, ai-input=yes

Sitemap: ${SITE.url}/sitemap-index.xml
`);
