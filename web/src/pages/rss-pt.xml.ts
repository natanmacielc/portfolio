import type { APIContext } from 'astro';
import { blogFeed } from '../lib/feed';
export const GET = (ctx: APIContext) => blogFeed('pt', ctx.site!);
