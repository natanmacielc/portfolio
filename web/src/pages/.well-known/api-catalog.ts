import type { APIRoute } from 'astro';
import { apiCatalog } from '../../lib/wellknown';
import { json } from '../../lib/http';
// RFC 9727. Extensionless: infra/scripts/publish-site.mjs uploads it as application/linkset+json.
export const GET: APIRoute = () => json(apiCatalog(), 'application/linkset+json');
