// CloudFront Function (cloudfront-js-2.0), viewer request, API behaviours. Tells the API who the viewer is in a
// header CloudFront itself sets: any copy the client sent is overwritten, so rate limiting can trust it (the API
// only accepts requests that came through CloudFront, see OriginGuard).
function handler(event) {
  event.request.headers['x-viewer-address'] = { value: event.viewer.ip };
  return event.request;
}
