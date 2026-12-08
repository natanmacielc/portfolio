/**
 * Responses for the build-time endpoints. In production S3 serves the files with the content type set on upload
 * (infra/scripts/content-types.mjs); these headers keep `astro dev` behaving the same.
 */
const respond = (body: BodyInit, type: string, extra: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': type, ...extra } });

export const text = (body: string) => respond(body, 'text/plain; charset=utf-8');
export const markdown = (body: string) => respond(body, 'text/markdown; charset=utf-8');
export const json = (data: unknown, type = 'application/json') =>
  respond(JSON.stringify(data, null, 2), type, { 'access-control-allow-origin': '*' });
