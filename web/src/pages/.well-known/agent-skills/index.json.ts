import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import { skillMd } from '../../../lib/wellknown';
import { json } from '../../../lib/http';
export const GET: APIRoute = () => json({
  $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
  skills: [{
    name: 'portfolio-mcp',
    type: 'skill-md',
    description: 'Agent-facing discovery skill for evaluating experience, services, availability, and starting an introduction through MCP.',
    url: '/.well-known/agent-skills/portfolio-mcp/SKILL.md',
    digest: `sha256:${createHash('sha256').update(skillMd()).digest('hex')}`,
  }],
});
