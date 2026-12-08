import type { APIRoute } from 'astro';
import { serverJson } from '../../../lib/wellknown';
import { json } from '../../../lib/http';
export const GET: APIRoute = () => json(serverJson());
