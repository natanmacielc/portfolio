import type { APIRoute, GetStaticPaths } from 'astro';
import { allMarkdownPaths, markdownHref, pageMarkdown } from '../lib/markdown';
import { markdown } from '../lib/http';
import type { Locale } from '../i18n/utils';

export const getStaticPaths: GetStaticPaths = async () =>
  (await allMarkdownPaths()).map(({ lang, path }) => ({ params: { md: markdownHref(lang, path).slice(1, -'.md'.length) }, props: { lang, path } }));

export const GET: APIRoute = async ({ props }) => markdown((await pageMarkdown(props.lang as Locale, props.path as string)) ?? '');
