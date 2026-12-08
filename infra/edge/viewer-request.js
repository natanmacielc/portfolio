// CloudFront Function (cloudfront-js-2.0), viewer request, default behaviour (S3). What Vercel's routes used to do:
//   - clean URLs: /about → /about/index.html, /about/ → 301 /about
//   - `Accept: text/markdown` on a page → its Markdown twin (/about.md)
//   - terminal clients: the home and resume pages → the resume (curl/HTTPie/xh get colour, wget plain text); any other
//     page → its Markdown twin, so a path that doesn't exist is a 404 for curl too, not the resume with a 200
// The cache key is the rewritten URI, so each variant is cached separately. Plain JS, no exports:
// the e2e server (web/e2e/serve.mjs) and infra/test load this same file.
var ANSI_TERMINAL = /^(curl|HTTPie|httpie|xh)\//;
var PLAIN_TERMINAL = /^[Ww]get\//;
var RESUME_PAGE = /^\/(pt\/?)?(resume)?$/;

function header(request, name) {
  var h = request.headers[name];
  return h ? h.value : '';
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;
  // Pages have no dot anywhere in the path; assets, twins, feeds and /.well-known/* all do.
  if (uri.indexOf('.') !== -1) return request;

  if (uri.length > 1 && uri.charAt(uri.length - 1) === '/') {
    var qs = Object.keys(request.querystring).map(function (k) {
      var v = request.querystring[k];
      return k + (v.value ? '=' + v.value : '');
    }).join('&');
    // Always one leading slash: "//host/" or "/\\host/" would otherwise become "Location: //host", a protocol-relative
    // redirect to another site. Hosts without a dot (2130706433 is 127.0.0.1) get past the dot check above.
    var clean = '/' + uri.replace(/^[\/\\]+/, '').replace(/[\/\\]+$/, '');
    return { statusCode: 301, statusDescription: 'Moved Permanently',
      headers: { location: { value: clean + (qs ? '?' + qs : '') } } };
  }

  var accept = header(request, 'accept');
  var agent = header(request, 'user-agent');
  if (accept.indexOf('text/markdown') !== -1) {
    if (/^\/(pt\/)?agents$/.test(uri)) request.uri = '/AGENTS.md';
    else if (uri === '/' || uri === '/pt') request.uri = (uri === '/' ? '' : uri) + '/index.md';
    else request.uri = uri + '.md';
  } else if (accept.indexOf('text/html') === -1 && (ANSI_TERMINAL.test(agent) || PLAIN_TERMINAL.test(agent))) {
    if (!RESUME_PAGE.test(uri)) request.uri = uri + '.md';
    else request.uri = ANSI_TERMINAL.test(agent) ? '/resume.ansi.txt' : '/resume.txt';
  } else {
    request.uri = (uri === '/' ? '' : uri) + '/index.html';
  }
  return request;
}
