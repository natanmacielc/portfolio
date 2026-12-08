import rss from '@astrojs/rss';
import { getPosts } from './content';
import { SITE } from './site';
import { href, type Locale } from '../i18n/utils';

const FEED = {
  en: { title: `${SITE.name} — Blog`, description: 'Notes on distributed systems, Java, payments, and building for agents.', language: 'en' },
  pt: { title: `${SITE.name} — Blog (PT-BR)`, description: 'Notas sobre sistemas distribuídos, Java, pagamentos e construir para agentes.', language: 'pt-BR' },
};

/** The blog's RSS feed for one language: /rss.xml and /rss-pt.xml. */
export async function blogFeed(lang: Locale, site: URL) {
  const { title, description, language } = FEED[lang];
  return rss({
    title,
    description,
    site,
    items: (await getPosts(lang)).map((p) => ({ title: p.data.title, description: p.data.description, pubDate: p.data.date, link: href(lang, `/blog/${p.slug}`), categories: p.data.tags })),
    customData: `<language>${language}</language>`,
  });
}
