import type { APIRoute } from 'astro';
import { serverCard } from '../../../lib/wellknown';
import { json } from '../../../lib/http';
export const GET: APIRoute = () => json(serverCard());
