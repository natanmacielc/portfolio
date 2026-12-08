import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const work = defineCollection({
  loader: glob({ pattern: '{en,pt}/*.md', base: '../content/work' }),
  schema: z.object({
    title: z.string(),
    org: z.string(),
    company: z.string(),
    category: z.enum(['client', 'open-source', 'personal']),
    year: z.number(),
    period: z.coerce.string(),
    order: z.number(),
    featured: z.boolean().default(false),
    caseStudy: z.boolean().default(false),
    role: z.string(),
    status: z.string().optional(),
    stack: z.string().optional(),
    tech: z.array(z.string()),
    summary: z.string(),
    links: z.object({ repo: z.url().optional(), site: z.url().optional() }).optional(),
    metrics: z.array(z.object({ value: z.string(), label: z.string() })).default([]),
  }),
});

const blog = defineCollection({
  loader: glob({ pattern: '{en,pt}/*.mdx', base: '../content/blog' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
  }),
});

export const collections = { work, blog };
