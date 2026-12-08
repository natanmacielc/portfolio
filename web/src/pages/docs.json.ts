import type { APIRoute } from 'astro';
import { SITE } from '../lib/site';
import { allMarkdownPaths, markdownHref } from '../lib/markdown';
import { href } from '../i18n/utils';
import { json } from '../lib/http';

export const GET: APIRoute = async () => {
  const docs = (await allMarkdownPaths()).map(({ lang, path }) => ({ lang, url: SITE.url + href(lang, path), markdown: SITE.url + markdownHref(lang, path) }));
  return json({ site: SITE.url, count: docs.length, docs });
};
