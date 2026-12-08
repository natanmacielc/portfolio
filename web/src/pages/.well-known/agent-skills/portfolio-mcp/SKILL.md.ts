import type { APIRoute } from 'astro';
import { skillMd } from '../../../../lib/wellknown';
import { markdown } from '../../../../lib/http';
export const GET: APIRoute = () => markdown(skillMd());
