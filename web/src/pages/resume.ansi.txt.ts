import type { APIRoute } from 'astro';
import { resumeTerminal } from '../lib/markdown';
import { text } from '../lib/http';
// Served to curl/HTTPie/xh on any page URL by the CloudFront viewer-request function (infra/edge).
export const GET: APIRoute = () => text(resumeTerminal('en'));
