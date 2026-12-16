import type { UiKey } from '../i18n/ui';

/** One link of the site's navigation. `children` makes it a dropdown in the desktop header. */
export type NavLink = { key: UiKey; path: string; children?: readonly NavLink[] };

/** The desktop header's navigation (the phone's dock and "More" sheet group the same pages: see Dock.astro). */
export const NAV: readonly NavLink[] = [
  { key: 'nav.portfolio', path: '/portfolio' },
  { key: 'nav.ai', path: '/ai', children: [
    { key: 'nav.ai.overview', path: '/ai' },
    { key: 'nav.holodeck', path: '/holodeck' },
    { key: 'nav.skills', path: '/skills' },
    { key: 'nav.agents', path: '/agents' },
    { key: 'nav.mcp', path: '/connect' },
  ] },
  { key: 'nav.demos', path: '/demos' },
  { key: 'nav.blog', path: '/blog' },
  { key: 'nav.about', path: '/about' },
  { key: 'nav.contact', path: '/contact' },
];

/**
 * The phone's "More" sheet: every page that is not in the dock (Home, Work, Contact), in two groups. A group with a
 * `parent` is that header dropdown, and its links are marked current the same way (`childCurrent`).
 */
export const MORE: { key: UiKey; parent?: NavLink; links: readonly NavLink[] }[] = [
  { key: 'sheet.ai', parent: NAV[1], links: NAV[1].children! },
  { key: 'sheet.site', links: [
    { key: 'nav.demos', path: '/demos' },
    { key: 'nav.blog', path: '/blog' },
    { key: 'nav.about', path: '/about' },
    { key: 'nav.resume', path: '/resume' },
  ] },
];

/** `page` (a path without locale) is `p` or below it; "/" only matches itself. */
export const isActive = (page: string, p: string) => (p === '/' ? page === '/' : page === p || page.startsWith(p + '/'));

/**
 * The `aria-current` of a dropdown link: 'page' on its own page, 'true' below it (Holodeck on /holodeck/control is the
 * menu's current item, not the current page). A link to the parent's own page (AI overview, /ai) only matches exactly:
 * every page under /ai would match it.
 */
export const childCurrent = (page: string, parent: NavLink, child: NavLink): 'page' | 'true' | undefined =>
  page === child.path ? 'page' : child.path !== parent.path && isActive(page, child.path) ? 'true' : undefined;
