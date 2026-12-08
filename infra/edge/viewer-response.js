// CloudFront Function (cloudfront-js-2.0), viewer response, default behaviour (S3). Adds the headers a static
// bucket can't: content negotiation (Vary), agent discovery (Link), CORS on /.well-known, and the security headers the
// managed SecurityHeadersPolicy lacks (it sets HSTS, X-Frame-Options, nosniff and Referrer-Policy). The page's own
// Content-Security-Policy, with the hashes of its inline scripts and styles, is a <meta> tag Astro writes at build time
// (web/astro.config.mjs); a <meta> policy can't carry frame-ancestors, so that part is sent here.
// Content types are set on upload (infra/scripts/publish-site.mjs).
var CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'";
var PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), ' +
  'midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=()';
var LINK = '</.well-known/api-catalog>; rel="api-catalog", </api/mcp>; rel="mcp", </llms.txt>; rel="describedby"';

// Public, read-only files meant for agents: browser-based agents may fetch them from any origin.
var AGENT_FILE = /^\/(\.well-known\/|llms(-full)?\.txt$|AGENTS\.md$|ai-index\.json$|docs\.json$)|\.md$/;

/** The page a Markdown twin mirrors: /about.md → /about, /index.md → /, /pt/index.md → /pt. Null for AGENTS.md. */
function canonicalOf(uri) {
  if (uri === '/AGENTS.md' || !/\.md$/.test(uri)) return null;
  var page = uri.replace(/\.md$/, '').replace(/\/index$/, '');
  return page === '' ? '/' : page;
}

function handler(event) {
  var uri = event.request.uri;
  var headers = event.response.headers;
  var page = uri.indexOf('.') === -1 || /\/index\.html$/.test(uri);
  // A page URL can answer with HTML, Markdown or the terminal resume, depending on these request headers.
  if (page || /\.md$/.test(uri) || /^\/resume(\.ansi)?\.txt$/.test(uri)) {
    headers['vary'] = { value: 'Accept, User-Agent' };
  }
  if (page) headers['link'] = { value: LINK };
  // Search engines index the HTML page, not its Markdown twin.
  var canonical = canonicalOf(uri);
  var host = event.request.headers.host ? event.request.headers.host.value : '';
  if (canonical && host) headers['link'] = { value: '<https://' + host + canonical + '>; rel="canonical"' };
  if (AGENT_FILE.test(uri)) headers['access-control-allow-origin'] = { value: '*' };
  headers['content-security-policy'] = { value: CSP };
  headers['permissions-policy'] = { value: PERMISSIONS };
  headers['cross-origin-opener-policy'] = { value: 'same-origin' };
  return event.response;
}
