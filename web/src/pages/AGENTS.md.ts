import type { APIRoute } from 'astro';
import { agentsMd } from '../lib/agents';
import { markdown } from '../lib/http';
export const GET: APIRoute = () => markdown(agentsMd());
