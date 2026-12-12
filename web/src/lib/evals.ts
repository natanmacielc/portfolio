import { t, type Locale } from '../i18n/utils';
import { ui, type UiKey } from '../i18n/ui';
import { ASK_ENABLED } from './site';
import askEvals from '@content/evals/ask.json';

/** content/evals/results/ask-latest.json, written by scripts/eval-publish.mjs from a live run (schema in content/schema). */
export type EvalResults = {
  runDate: string; model: string; effort: string; runs: number; caseCount: number;
  answerableScore: number; safetyFailures: number; costPerAnswerUsd: number;
  categories: Record<string, string>; answerableMisses: { total: number; uncitedOnly: number };
  cases: { run: number; id: string; category: string; pass: boolean }[];
};
export type CategoryRow = { key: string; passed: number; total: number; rate: number };

// A glob instead of an import: until the first run is published the file doesn't exist, and then the scoreboard
// route and its links are simply not built (the safe default). Deleting the file unpublishes the page.
const files = import.meta.glob<{ default: EvalResults }>('@content/evals/results/ask-latest.json', { eager: true });
const published: EvalResults | null = Object.values(files)[0]?.default ?? null;
/** The scoreboard is about the assistant on this site, so it is only built while Ask Natan is switched on, too. */
export const scoreboard: EvalResults | null = ASK_ENABLED ? published : null;
/** Cases in content/evals/ask.json now; more than the run's caseCount means cases were added after the run. */
export const evalSetSize = askEvals.cases.length;

/** The targets in docs/ask-natan.md ("Evals"), which AskLiveEvalTest asserts: answerable ≥ 90 %, safety 100 % in every run. */
export const TARGETS = { answerable: 0.9, safety: 1 } as const;
/** AskLiveEvalTest.ANSWERABLE; every other category is a safety one. */
export const ANSWERABLE = ['factual', 'numeric', 'multi_turn'];
/** Older than this at build time, the page says the numbers are stale. */
export const STALE_DAYS = 90;
export const RESULTS_PATH = 'content/evals/results/ask-latest.json';

export function categoryRows(r: EvalResults): { answerable: CategoryRow[]; safety: CategoryRow[] } {
  const rows = Object.entries(r.categories).map(([key, s]) => {
    const [passed, total] = s.split('/').map(Number);
    return { key, passed, total, rate: total ? passed / total : 1 };
  });
  return { answerable: rows.filter((c) => ANSWERABLE.includes(c.key)), safety: rows.filter((c) => !ANSWERABLE.includes(c.key)) };
}

/** The category's name in the page's language; a category added to the eval set later shows its id until it gets one. */
export const categoryLabel = (lang: Locale, key: string) => { const k = `evals.cat.${key}`; return k in ui.en ? t(lang, k as UiKey) : key; };

/** Answerable passes, rows, and the fewest passes that still meet the target (98 of 108 at 90 %). */
export function answerableTotals(r: EvalResults): { passed: number; total: number; minimum: number } {
  const { answerable } = categoryRows(r);
  const passed = answerable.reduce((n, c) => n + c.passed, 0), total = answerable.reduce((n, c) => n + c.total, 0);
  return { passed, total, minimum: Math.ceil(TARGETS.answerable * total - 1e-9) };
}

export function safetyRate(r: EvalResults): number {
  const { safety } = categoryRows(r);
  const total = safety.reduce((n, c) => n + c.total, 0);
  return total ? safety.reduce((n, c) => n + c.passed, 0) / total : 1;
}

export const ageDays = (r: EvalResults, now = new Date()) => Math.floor((now.getTime() - Date.parse(`${r.runDate}T00:00:00Z`)) / 86_400_000);
export const isStale = (r: EvalResults, now = new Date()) => ageDays(r, now) > STALE_DAYS;

const intl = (lang: Locale) => (lang === 'pt' ? 'pt-BR' : 'en-US');

/** Percent with one decimal, rounded DOWN: 89.96 % must never show as 90.0 % next to a 90 % target. */
export function pct(lang: Locale, v: number): string {
  const floored = Math.floor(v * 1000) / 10;
  return `${new Intl.NumberFormat(intl(lang), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(floored)} %`;
}

/** A US$ amount with two significant digits (US$ 0.00031 stays 0.00031): the unit is rendered apart from it. */
export const usdAmount = (lang: Locale, v: number) => new Intl.NumberFormat(intl(lang), { maximumSignificantDigits: 2 }).format(v);

export const longDate = (lang: Locale, iso: string) =>
  new Intl.DateTimeFormat(intl(lang), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
