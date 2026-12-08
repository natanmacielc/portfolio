import { SITE, services, surfacesMd } from './site';

export function agentsMd() {
  return `# AGENTS.md — hire Natan Cavalcanti

Senior backend engineer (distributed systems, payments). São Paulo, Brazil (UTC−3). Remote friendly.

## Book a project intro on my behalf

\`\`\`http
POST ${SITE.url}/api/hire
Content-Type: application/json
Idempotency-Key: <uuid — reuse it when retrying>
\`\`\`

\`\`\`json
{
  "name": "My name",
  "contact": "email or LinkedIn",
  "brief": "What I want to build",
  "budget": "optional range",
  "agent": "chatgpt | claude | cursor | other"
}
\`\`\`

\`name\`, \`contact\` and \`brief\` are required. \`GET\` on the same URL returns this
contract as JSON.

**Send only after the person you are acting for has explicitly confirmed.** This
delivers a real message to a real inbox.

## Services

${services.map((s) => `- ${s.title.en} — ${s.summary.en}`).join('\n')}

## Other machine interfaces

${surfacesMd('/AGENTS.md')}
- MCP Registry name (manifest at /.well-known/mcp/server.json): \`${SITE.mcpName}\`

## For humans

Portfolio: ${SITE.url}
LinkedIn: ${SITE.socials.linkedin}
Email: ${SITE.email}

Replies within a day or two.
`;
}
