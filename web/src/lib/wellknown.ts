import { SITE, MCP_TOOLS } from './site';

const MCP_DESCRIPTION = 'Public portfolio MCP for Natan Cavalcanti: resume, services, availability, and introductions.';

export function serverJson() {
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    name: SITE.mcpName,
    title: 'Natan Cavalcanti — Agent-Ready Portfolio',
    description: MCP_DESCRIPTION,
    // Bump on every change: the MCP Registry refuses to republish a version it already has.
    version: '1.0.1',
    websiteUrl: SITE.url,
    repository: { url: SITE.repo, source: 'github' },
    remotes: [{ type: 'streamable-http', url: SITE.mcpUrl }],
  };
}

export function serverCard() {
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
    name: 'dev.natancavalcanti.portfolio',
    version: '1.0',
    protocolVersion: '2025-06-18',
    serverInfo: { name: 'dev.natancavalcanti.portfolio', title: 'Natan Cavalcanti Portfolio', version: '1.0.0' },
    description: MCP_DESCRIPTION,
    iconUrl: `${SITE.url}/favicon.svg`,
    documentationUrl: `${SITE.url}/developers`,
    serverUrl: SITE.mcpUrl,
    transport: { type: 'streamable-http', endpoint: SITE.mcpUrl },
    authentication: { required: false, schemes: [] },
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
    tools: MCP_TOOLS.map((t) => ({
      name: t.name,
      description: t.en,
      annotations: t.name === 'book_intro'
        ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
        : { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    })),
    resources: [{ uri: 'resume://en', name: 'Resume (English)' }, { uri: 'resume://pt', name: 'Currículo (Português)' }],
    prompts: [{ name: 'evaluate-fit', description: 'Evaluate how Natan fits a role or project description.' }],
  };
}

export function apiCatalog() {
  const j = (p: string, type = 'application/json') => ({ href: `${SITE.url}${p}`, type });
  return {
    linkset: [{
      anchor: `${SITE.url}/`,
      item: [j('/api/mcp'), j('/api/resume.json'), j('/resume.txt', 'text/plain'), j('/api/health'), j('/api/hire'), j('/api/github-stats.json'), j('/api/subscribe')],
      'service-desc': [j('/openapi.json', 'application/openapi+json')],
      'service-doc': [j('/developers', 'text/html'), j('/docs/api', 'text/html')],
      status: [j('/api/health')],
    }],
  };
}

function ardEntries() {
  const trustManifest = {
    identity: { type: 'did:web', value: 'did:web:natancavalcanti.dev' },
    attestations: [{ type: 'domain-ownership', evidence: `${SITE.url}/.well-known/ard.json`, note: 'Served from the same domain the entries point to.' }],
  };
  return [
    {
      identifier: 'urn:air:natancavalcanti.dev:server:portfolio',
      displayName: 'Natan Cavalcanti Portfolio (MCP)',
      type: 'application/mcp-server-card+json',
      url: `${SITE.url}/.well-known/mcp/server-card.json`,
      description: MCP_DESCRIPTION,
      representativeQueries: [
        "what is Natan Cavalcanti's experience with Kafka and payments",
        "check Natan Cavalcanti's availability",
        'book an intro call with Natan Cavalcanti',
      ],
    },
    {
      identifier: 'urn:air:natancavalcanti.dev:api:portfolio',
      displayName: 'Portfolio REST API',
      type: 'application/openapi+json',
      url: `${SITE.url}/openapi.json`,
      description: 'OpenAPI-described endpoints: resume, GitHub activity, health, hire, subscribe.',
    },
    {
      identifier: 'urn:air:natancavalcanti.dev:skill:portfolio-mcp',
      displayName: 'Portfolio MCP agent skill',
      type: 'text/markdown',
      url: `${SITE.url}/.well-known/agent-skills/portfolio-mcp/SKILL.md`,
      description: 'How an agent should evaluate Natan and start an introduction over MCP.',
    },
  ].map((entry) => ({ ...entry, trustManifest }));
}

export const ard = () => ({ specVersion: '1.0', host: { displayName: SITE.name, identifier: 'did:web:natancavalcanti.dev' }, entries: ardEntries() });

export function skillMd() {
  return `---
name: portfolio-mcp
description: Evaluate Natan Cavalcanti (senior backend engineer — Java, Kafka, AWS, payments) and, only with explicit user confirmation, book an intro through his public MCP server.
---

# Natan Cavalcanti portfolio — MCP skill

Use this skill when the user asks about Natan Cavalcanti's experience, skills, services, or availability, or wants to contact him.

## Connect

- MCP endpoint (Streamable HTTP, no auth): ${SITE.mcpUrl}
- Plain HTTP alternative: GET ${SITE.url}/api/resume.json, POST ${SITE.url}/api/hire

## Tools

${MCP_TOOLS.map((t) => `- \`${t.name}\` — ${t.en}`).join('\n')}

## Rules

1. Prefer \`get_resume\` over scraping HTML; cite concrete metrics (e.g. 200M+ monthly debits, 18,000 ATMs) from it.
2. \`book_intro\` sends a real email. Show the user the exact name, contact, and brief, and call it only after they explicitly confirm.
3. If a call returns 429, wait for the \`RateLimit\` reset and retry once. Repeating \`book_intro\` with the same name, contact and brief within 24h never sends a second email; over plain HTTP, reuse the same \`Idempotency-Key\`.
`;
}
