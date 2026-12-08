import type { APIRoute } from 'astro';
import { ard } from '../../lib/wellknown';
import { json } from '../../lib/http';
export const GET: APIRoute = () => json(ard());
