import { ui, defaultLocale, locales, type Locale, type UiKey } from './ui';

export { locales, defaultLocale };
export type { Locale };

export function t(lang: Locale, key: UiKey): string {
  return ui[lang][key] ?? ui[defaultLocale][key];
}

/** Localized string pair → string */
export type L10n<T = string> = { en: T; pt: T };
export function l<T>(value: L10n<T>, lang: Locale): T {
  return value[lang] ?? value.en;
}

/** "/about" → "/pt/about" for pt, unchanged for en. */
export function href(lang: Locale, path: string): string {
  const clean = path === '/' ? '' : path;
  if (lang === defaultLocale) return clean || '/';
  return `/${lang}${clean}`;
}

/** Strip a locale prefix from a pathname. */
export function stripLocale(pathname: string): string {
  const m = pathname.match(/^\/(pt)(\/.*)?$/);
  return m ? m[2] || '/' : pathname || '/';
}

export function langFromPath(pathname: string): Locale {
  return /^\/pt(\/|$)/.test(pathname) ? 'pt' : 'en';
}

/** getStaticPaths helper for [...locale] routes. */
export function localeParams() {
  return [{ params: { locale: undefined } }, { params: { locale: 'pt' } }];
}

export function localeFromParam(param: string | undefined): Locale {
  return param === 'pt' ? 'pt' : 'en';
}

export function formatDate(date: Date, lang: Locale, opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }) {
  return date.toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'en-US', { timeZone: 'UTC', ...opts });
}
