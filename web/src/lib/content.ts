import { getCollection, type CollectionEntry } from 'astro:content';
import readingTime from 'reading-time';
import type { Locale } from '../i18n/utils';

export type Work = CollectionEntry<'work'> & { slug: string };
export type Post = CollectionEntry<'blog'> & { slug: string; minutes: number };

const slugOf = (id: string) => id.split('/').pop()!.replace(/\.(md|mdx)$/, '');

export async function getWork(lang: Locale): Promise<Work[]> {
  const all = await getCollection('work', (e) => e.id.startsWith(`${lang}/`));
  return all.map((e) => ({ ...e, slug: slugOf(e.id) })).sort((a, b) => a.data.order - b.data.order);
}

export async function getPosts(lang: Locale): Promise<Post[]> {
  const all = await getCollection('blog', (e) => e.id.startsWith(`${lang}/`) && !e.data.draft);
  return all
    .map((e) => ({ ...e, slug: slugOf(e.id), minutes: Math.max(1, Math.ceil(readingTime(e.body ?? '').minutes)) }))
    .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}
