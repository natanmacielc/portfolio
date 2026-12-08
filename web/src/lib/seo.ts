import { SITE, resume, faq } from './site';
import { l, type Locale } from '../i18n/utils';

const PERSON_ID = `${SITE.url}/#person`;
const ORG_ID = `${SITE.url}/#organization`;
const SITE_ID = `${SITE.url}/#website`;

/** The generated social card of a page: /about → /og/about.png, the PT home → /og/pt/index.png. */
export const ogImagePath = (lang: Locale, path: string) => `/og${lang === 'pt' ? '/pt' : ''}${path === '/' ? '/index' : path}.png`;

export function personGraph(lang: Locale) {
  const r = resume(lang);
  const current = r.experience.find((e) => !e.end);
  const knowsAbout = [
    ...r.skills.ai,
    ...r.skills.ai_tools,
    'Amazon Web Services',
    ...r.skills.languages,
    ...r.skills.backend,
    ...r.skills.messaging,
    'Kubernetes',
    'Terraform',
    'Distributed systems',
    'Event-driven architecture',
    'Idempotency',
    'Site reliability (SLI/SLO)',
  ];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': PERSON_ID,
        name: SITE.name,
        url: SITE.url,
        image: `${SITE.url}/og/index.png`,
        jobTitle: current?.role ?? r.role,
        description: r.summary,
        email: `mailto:${SITE.email}`,
        address: { '@type': 'PostalAddress', addressLocality: 'São Paulo', addressCountry: 'BR' },
        ...(current ? { worksFor: { '@type': 'Organization', name: current.org } } : {}),
        alumniOf: r.education.map((e) => ({ '@type': 'EducationalOrganization', name: e.school })),
        hasCredential: r.certifications.map((c) => ({
          '@type': 'EducationalOccupationalCredential',
          name: c.name,
          credentialCategory: 'certification',
          recognizedBy: { '@type': 'Organization', name: c.issuer },
        })),
        knowsAbout,
        knowsLanguage: ['pt-BR', 'en'],
        sameAs: [SITE.socials.github, SITE.socials.linkedin],
      },
      {
        '@type': 'Organization',
        '@id': ORG_ID,
        name: SITE.org,
        url: SITE.url,
        logo: { '@type': 'ImageObject', url: `${SITE.url}/icon-512.png`, width: 512, height: 512 },
        founder: { '@id': PERSON_ID },
        contactPoint: { '@type': 'ContactPoint', contactType: 'sales', email: SITE.email, url: `${SITE.url}/contact` },
      },
      {
        '@type': 'WebSite',
        '@id': SITE_ID,
        url: SITE.url,
        name: `${SITE.name} — ${l(SITE.role, lang)}`,
        inLanguage: lang === 'pt' ? 'pt-BR' : 'en',
        publisher: { '@id': ORG_ID },
        author: { '@id': PERSON_ID },
      },
    ],
  };
}

export function faqGraph(lang: Locale) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({
      '@type': 'Question',
      name: l(f.q, lang),
      acceptedAnswer: { '@type': 'Answer', text: l(f.a, lang) },
    })),
  };
}

export function articleGraph(opts: { title: string; description: string; url: string; date: Date; lang: Locale; tags: string[] }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: opts.title,
    description: opts.description,
    url: opts.url,
    datePublished: opts.date.toISOString(),
    inLanguage: opts.lang === 'pt' ? 'pt-BR' : 'en',
    keywords: opts.tags.join(', '),
    author: { '@id': PERSON_ID, '@type': 'Person', name: SITE.name },
    publisher: { '@id': ORG_ID },
    image: `${SITE.url}/og${new URL(opts.url).pathname}.png`,
  };
}

export function breadcrumbGraph(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}
