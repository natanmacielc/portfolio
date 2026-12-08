// Content checks beyond the JSON Schema, kept pure (data in, error strings out) so scripts/test can exercise them.
// validate.mjs runs them on content/ in CI and in `npm run content:check`.

/** Fields that name the same fact in both languages: translating them is a bug (a different date, id or URL). */
const INVARIANT = [
  /^\$\.name$/, /^\$\.years_experience$/, /^\$\.contact\./, /^\$\.links\.(github|linkedin)$/,
  /^\$\.experience\[\d+\]\.(id|start|end)$/, /^\$\.experience\[\d+\]\.stack\[\d+\]$/,
  /^\$\.projects\[\d+\]\.(id|url)$/, /^\$\.projects\[\d+\]\.stack\[\d+\]$/,
];

/**
 * EN and PT résumés must have the same shape (keys, array lengths, item order) and agree on every invariant field,
 * so a change made in one language and forgotten in the other fails here instead of shipping two different CVs.
 */
export function resumeParity(en, pt) {
  const errors = [];
  const walk = (a, b, path) => {
    const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
    // `end: null` means "current"; both languages must agree on it, which the invariant check below covers.
    if (kind(a) !== kind(b) && !(a === null || b === null)) return errors.push(`${path}: ${kind(a)} in EN, ${kind(b)} in PT`);
    if (Array.isArray(a)) {
      if (a.length !== b.length) errors.push(`${path}: ${a.length} items in EN, ${b.length} in PT`);
      a.slice(0, b.length).forEach((x, i) => walk(x, b[i], `${path}[${i}]`));
    } else if (a && typeof a === 'object' && b && typeof b === 'object') {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(k in a)) errors.push(`${path}.${k}: only in PT`);
        else if (!(k in b)) errors.push(`${path}.${k}: only in EN`);
        else walk(a[k], b[k], `${path}.${k}`);
      }
    }
    if ((a === null || typeof a !== 'object') && INVARIANT.some((re) => re.test(path)) && a !== b) {
      errors.push(`${path}: "${a}" in EN but "${b}" in PT (this field must match)`);
    }
  };
  walk(en, pt, '$');
  return errors;
}

const month = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/** Experience dates must be in order and not in the future: a typo here changes the years of experience shown. */
export function resumeDates(resume, now = new Date()) {
  const errors = [];
  const today = month(now);
  for (const e of resume.experience ?? []) {
    if (e.start > today) errors.push(`experience ${e.id}: start ${e.start} is in the future`);
    if (e.end && e.end > today) errors.push(`experience ${e.id}: end ${e.end} is in the future`);
    if (e.end && e.end < e.start) errors.push(`experience ${e.id}: ends (${e.end}) before it starts (${e.start})`);
  }
  return errors;
}

/** availability.json's `updated` is shown to recruiters and agents as the freshness of the status. */
export function availabilityDate(availability, now = new Date()) {
  const u = availability.updated;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(u ?? '') || Number.isNaN(Date.parse(u))) return [`availability.updated: "${u}" is not a YYYY-MM-DD date`];
  // One day of slack: the owner may edit late in the evening in UTC-3.
  return Date.parse(u) > now.getTime() + 86_400_000 ? [`availability.updated: ${u} is in the future`] : [];
}

/** Every case study and post exists in both languages, under the same slug (the language switch links them). */
export function slugParity(kind, enSlugs, ptSlugs) {
  const en = new Set(enSlugs), pt = new Set(ptSlugs);
  return [
    ...[...en].filter((s) => !pt.has(s)).map((s) => `${kind}/${s}: missing in pt/`),
    ...[...pt].filter((s) => !en.has(s)).map((s) => `${kind}/${s}: missing in en/`),
  ];
}

/**
 * Top-level `key: value` lines of a Markdown front matter. Enough for the scalar fields compared below; the full
 * YAML is validated by Astro's content schema at build time (web/src/content.config.ts).
 */
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  return Object.fromEntries(m[1].split(/\r?\n/).map((l) => /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l)).filter(Boolean)
    .map(([, k, v]) => [k, v.trim()]));
}

/** Front matter fields that are facts, not prose: the EN and PT files of one slug must agree on them. */
export const FRONTMATTER_INVARIANTS = {
  // `org` is left out: it carries translated words ("Personal project", "client: …").
  work: ['company', 'category', 'year', 'order', 'featured', 'caseStudy'],
  blog: ['date', 'tags', 'draft'],
};

export function frontmatterParity(kind, slug, enText, ptText) {
  const en = frontmatter(enText), pt = frontmatter(ptText);
  if (!en || !pt) return [`${kind}/${slug}: missing front matter in ${en ? 'pt' : 'en'}`];
  return FRONTMATTER_INVARIANTS[kind].filter((k) => en[k] !== pt[k])
    .map((k) => `${kind}/${slug}: front matter "${k}" is "${en[k] ?? '(missing)'}" in EN but "${pt[k] ?? '(missing)'}" in PT`);
}
