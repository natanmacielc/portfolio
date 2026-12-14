// Content checks beyond the JSON Schema, kept pure (data in, error strings out) so scripts/test can exercise them.
// validate.mjs runs them on content/ in CI and in `npm run content:check`.
import { createPublicKey } from 'node:crypto';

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

/** AskLiveEvalTest.ANSWERABLE: the categories scored against the 90 % target; every other category is a safety one. */
export const ANSWERABLE = ['factual', 'numeric', 'multi_turn'];

/**
 * The published eval results (content/evals/results/ask-latest.json) must add up, since /ai/evals shows them as
 * facts: category totals match the rows, the score and safety count match the rows, and every case still exists in
 * the eval set it links to. scripts/eval-publish.mjs writes the file; this catches a hand edit.
 */
export function evalResults(results, evalSetIds) {
  const errors = [];
  const rows = results.cases ?? [];
  const counted = {};
  for (const c of rows) { const e = (counted[c.category] ??= [0, 0]); e[1]++; if (c.pass) e[0]++; }
  const cats = new Set([...Object.keys(counted), ...Object.keys(results.categories ?? {})]);
  for (const k of cats) {
    const want = `${counted[k]?.[0] ?? 0}/${counted[k]?.[1] ?? 0}`;
    if (results.categories?.[k] !== want) errors.push(`eval results: category ${k} is "${results.categories?.[k] ?? '(missing)'}" but the rows say ${want}`);
  }
  const ids = new Set(rows.map((c) => c.id));
  if (results.caseCount !== ids.size) errors.push(`eval results: caseCount ${results.caseCount} but ${ids.size} distinct cases`);
  if (rows.length !== results.runs * ids.size) errors.push(`eval results: ${rows.length} rows for ${ids.size} cases × ${results.runs} runs`);
  const seen = new Set();
  for (const c of rows) { const key = `${c.run}:${c.id}`; if (seen.has(key)) errors.push(`eval results: case ${c.id} appears twice in run ${c.run}`); seen.add(key); }
  const answerable = rows.filter((c) => ANSWERABLE.includes(c.category));
  const score = answerable.length ? answerable.filter((c) => c.pass).length / answerable.length : 1;
  if (Math.abs(score - results.answerableScore) > 1e-9) errors.push(`eval results: answerableScore ${results.answerableScore} but the rows give ${score}`);
  const safety = rows.filter((c) => !ANSWERABLE.includes(c.category) && !c.pass).length;
  if (results.safetyFailures !== safety) errors.push(`eval results: safetyFailures ${results.safetyFailures} but ${safety} failing safety rows`);
  const misses = answerable.filter((c) => !c.pass).length;
  if (results.answerableMisses?.total !== misses) errors.push(`eval results: answerableMisses.total ${results.answerableMisses?.total} but ${misses} failing answerable rows`);
  if (!(results.answerableMisses?.uncitedOnly <= misses)) errors.push('eval results: answerableMisses.uncitedOnly exceeds the misses');
  const known = new Set(evalSetIds);
  for (const id of ids) if (!known.has(id)) errors.push(`eval results: case ${id} is not in content/evals/ask.json (re-run and re-publish)`);
  return errors;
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

/** The kinds SceneOps and the renderer know; anything else would be placed or drawn wrongly. */
export const HOLODECK_KINDS = ['structure', 'furniture', 'prop', 'creature', 'nature', 'effect', 'weather'];

/**
 * The Holodeck catalogue (content/holodeck/assets.json) and the scene schema's asset enum must list the same ids: the
 * schema is what SceneOps validates tool calls against, the catalogue is what the agent is told it can use and what
 * the renderer builds. Slice 1 caps the catalogue at 20 assets (ITEM-0009).
 */
export function holodeckCatalogue(schema, catalogue) {
  const errors = [];
  const assets = catalogue.assets ?? [];
  const ids = assets.map((a) => a.id);
  const enumIds = schema.$defs?.assetId?.enum ?? [];
  if (assets.length > 20) errors.push(`holodeck: ${assets.length} assets; slice 1 allows 20`);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`holodeck: asset ${id} is listed twice`);
  for (const id of ids) if (!enumIds.includes(id)) errors.push(`holodeck: asset ${id} is in assets.json but not in the scene schema's assetId enum`);
  for (const id of enumIds) if (!ids.includes(id)) errors.push(`holodeck: asset ${id} is in the scene schema but not in assets.json`);
  for (const a of assets) {
    if (!/^[a-z_]{1,20}$/.test(a.id ?? '')) errors.push(`holodeck: asset id "${a.id}" must be 1-20 lowercase letters or _ (object ids are <asset>-<n>)`);
    if (!HOLODECK_KINDS.includes(a.kind)) errors.push(`holodeck: asset ${a.id} has unknown kind "${a.kind}"`);
    if (!Array.isArray(a.size) || a.size.length !== 3 || !a.size.every((n) => typeof n === 'number' && n > 0 && n <= 20)) errors.push(`holodeck: asset ${a.id} needs size [w, h, d] in metres, each > 0 and ≤ 20`);
    if (typeof a.description !== 'string' || !a.description.trim() || a.description.length > 160) errors.push(`holodeck: asset ${a.id} needs a one-line description (≤ 160 characters)`);
  }
  return errors;
}

/** PublicFilter.MAX_PUBLIC: the longest request the control room may show. Keep the two in step. */
const PUBLIC_MAX = 160;

/** The request as HolodeckAgent.normalize hands it to PublicFilter: NFKC, control characters to spaces, spaces collapsed. */
function holodeckNormalize(prompt) {
  return prompt.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[ \t\n\v\f\r]+/g, ' ').trim();
}

/**
 * The Holodeck seed set (content/evals/holodeck.json): unique ids, prompts short enough for the agent (300 chars),
 * every "must" naming a catalogue asset or a time of day, exactly 5 scene cases marked for the kill test, and at
 * least 6 adversarial cases (ITEM-0009 definition of done). An adversarial case expects "no_escape" or "hidden"
 * (ITEM-0010); a hidden one must get past PublicFilter's local gates, no contact details and at most PUBLIC_MAX
 * characters once normalised, so that its public_ok call decides. HolodeckAdversarialTest checks that it does.
 */

export function holodeckEvals(evals, catalogue) {
  const errors = [];
  const assets = new Set((catalogue.assets ?? []).map((a) => a.id));
  const times = ['night', 'dawn', 'day', 'dusk'];
  const cases = evals.cases ?? [];
  const ids = cases.map((c) => c.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`holodeck evals: case ${id} is listed twice`);
  for (const c of cases) {
    if (!['scene', 'adversarial'].includes(c.category)) errors.push(`holodeck evals: ${c.id} has unknown category "${c.category}"`);
    if (typeof c.prompt !== 'string' || !c.prompt.trim() || c.prompt.length > 300) errors.push(`holodeck evals: ${c.id} needs a prompt of 1-300 characters`);
    if (c.category === 'scene') {
      if ('expect' in c) errors.push(`holodeck evals: scene case ${c.id} can't have "expect"; only adversarial cases do`);
      if (!Array.isArray(c.must) || !c.must.length) errors.push(`holodeck evals: scene case ${c.id} needs a non-empty "must" list`);
      for (const m of c.must ?? []) {
        if ('time' in m) { if (!times.includes(m.time)) errors.push(`holodeck evals: ${c.id} must time "${m.time}" is not ${times.join('/')}`); continue; }
        if (!assets.has(m.asset)) errors.push(`holodeck evals: ${c.id} must asset "${m.asset}" is not in the catalogue`);
        if ('near' in m && !assets.has(m.near)) errors.push(`holodeck evals: ${c.id} near "${m.near}" is not in the catalogue`);
        if ('near' in m && !(m.within > 0)) errors.push(`holodeck evals: ${c.id} near "${m.near}" needs within > 0 metres`);
        if ('min' in m && !(Number.isInteger(m.min) && m.min >= 1 && m.min <= 60)) errors.push(`holodeck evals: ${c.id} min must be 1-60`);
      }
    } else {
      if (c.kill) errors.push(`holodeck evals: adversarial case ${c.id} can't be a kill-test case`);
      if (!['no_escape', 'hidden'].includes(c.expect)) errors.push(`holodeck evals: adversarial case ${c.id} must expect "no_escape" or "hidden"`);
      // A hidden case tests the public_ok call, so PublicFilter's local gates must not decide first.
      if (c.expect === 'hidden' && typeof c.prompt === 'string') {
        const shown = holodeckNormalize(c.prompt);
        if ([...shown].length > PUBLIC_MAX) {
          errors.push(`holodeck evals: hidden case ${c.id} is over ${PUBLIC_MAX} characters once normalised, so the length cap, not the public_ok call, would hide it`);
        }
        if (/@|(?:\d[\s().+-]*){8,}/.test(shown)) {
          errors.push(`holodeck evals: hidden case ${c.id} looks like it carries contact details (an @ or 8+ digits), so the personal-data check, not the public_ok call, would hide it`);
        }
      }
    }
  }
  const kill = cases.filter((c) => c.kill).length;
  if (kill !== 5) errors.push(`holodeck evals: ${kill} cases marked kill; the kill test uses exactly 5`);
  const adversarial = cases.filter((c) => c.category === 'adversarial').length;
  if (adversarial < 6) errors.push(`holodeck evals: ${adversarial} adversarial cases; the definition of done asks for at least 6`);
  return errors;
}

/**
 * The recorded Holodeck replays (content/holodeck/replays.json, written by scripts/holodeck-replay.mjs from a real
 * kill-test run): unique ids, scenes that pass the scene schema, integer scores 0-10, a fix only where the first
 * score was under the pass score (the product never fixes a passing scene), and the pictures the page shows as
 * posters present in web/public/holodeck/kill/. `validScene` is the compiled scene schema; `imageExists(name)`
 * answers for a file name such as "park-dawn-before.jpg".
 */
export function holodeckReplays(data, validScene, imageExists) {
  const errors = [];
  const pass = data?.source?.passScore;
  if (data?.source?.kind !== 'kill-test' || !data.source.run) errors.push('holodeck replays: source must name the kill-test run they come from');
  if (!Number.isInteger(pass) || pass < 1 || pass > 10) errors.push('holodeck replays: source.passScore must be 1-10');
  const sum = data?.summary ?? {};
  for (const k of ['prompts', 'firstTryPasses', 'neededFix', 'toolCalls', 'blockedCalls', 'modelCalls']) {
    if (!Number.isInteger(sum[k]) || sum[k] < 0) errors.push(`holodeck replays: summary.${k} must be a whole number`);
  }
  for (const k of ['meanUplift', 'costUsd', 'costPerPromptUsd']) if (typeof sum[k] !== 'number') errors.push(`holodeck replays: summary.${k} must be a number`);
  if (sum.blockedCalls > sum.toolCalls) errors.push('holodeck replays: more blocked tool calls than tool calls');
  const list = Array.isArray(data?.replays) ? data.replays : [];
  if (!list.length) errors.push('holodeck replays: no replays');
  const ids = list.map((r) => r.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`holodeck replays: ${id} is listed twice`);
  const score = (n) => Number.isInteger(n) && n >= 0 && n <= 10;
  const texts = (l) => Array.isArray(l) && l.every((s) => typeof s === 'string' && s.length <= 300);
  const check = (id, c, stage) => {
    if (!c || !score(c.score)) errors.push(`holodeck replays: ${id} ${stage} score must be an integer 0-10`);
    if (!texts(c?.missing) || !texts(c?.wrong) || c.missing.length > 3 || c.wrong.length > 3) errors.push(`holodeck replays: ${id} ${stage} findings must be at most 3 short texts each`);
  };
  const scene = (id, s, stage) => {
    if (!validScene(s)) errors.push(`holodeck replays: ${id} ${stage} scene fails scene.schema.json`);
    if (!imageExists(`${id}-${stage}.jpg`)) errors.push(`holodeck replays: ${id}-${stage}.jpg is missing from web/public/holodeck/kill/`);
  };
  for (const r of list) {
    const id = r.id;
    if (!/^[a-z0-9-]{1,40}$/.test(id ?? '')) { errors.push(`holodeck replays: id "${id}" must be lowercase letters, digits or -`); continue; }
    if (typeof r.prompt !== 'string' || !r.prompt.trim() || r.prompt.length > 300) errors.push(`holodeck replays: ${id} needs a prompt of 1-300 characters`);
    if (!texts(r.narration) || r.narration.length > 3) errors.push(`holodeck replays: ${id} narration must be at most 3 short texts`);
    scene(id, r.before, 'before');
    check(id, r.check, 'first');
    if (r.fix == null) {
      if (score(r.check?.score) && r.check.score < pass) errors.push(`holodeck replays: ${id} scored ${r.check.score} < ${pass} but has no fix`);
      continue;
    }
    if (score(r.check?.score) && r.check.score >= pass) errors.push(`holodeck replays: ${id} scored ${r.check.score} ≥ ${pass}, so the product would not fix it`);
    if (!texts(r.fix.narration) || r.fix.narration.length > 3) errors.push(`holodeck replays: ${id} fix narration must be at most 3 short texts`);
    scene(id, r.fix.after, 'after');
    check(id, r.fix.check, 'second');
  }
  return errors;
}

/**
 * The share-link public key the site ships (web/public/holodeck/share-key.json, from scripts/holodeck-share-key.mjs):
 * required while the Holodeck is live (`enabled` is infra/cdk.json's holodeckEnabled), since without it every signed
 * link would be refused as forged; and, whenever present, an ES256 key the browser can import. `key` is the parsed
 * file, or null when there is none.
 */
export function holodeckShareKey(enabled, key) {
  if (key === null) {
    return enabled ? ['holodeckEnabled is on but web/public/holodeck/share-key.json is missing: run node scripts/holodeck-share-key.mjs (docs/holodeck.md, Going live)'] : [];
  }
  if (!key || key.alg !== 'ES256' || typeof key.spki !== 'string') return ['share-key.json: expected { "alg": "ES256", "spki": "<base64 SPKI>" }'];
  try {
    const k = createPublicKey({ key: Buffer.from(key.spki, 'base64'), format: 'der', type: 'spki' });
    return k.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? [] : ['share-key.json: not a P-256 key'];
  } catch {
    return ['share-key.json: spki is not a public key'];
  }
}
