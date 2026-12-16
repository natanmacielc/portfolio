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

/** The phone's "More" sheet: every page that is not in the dock (Home, Work, Contact), in two groups. */
export const MORE: { key: UiKey; links: readonly NavLink[] }[] = [
  { key: 'sheet.ai', links: NAV[1].children! },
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
 * A dropdown link is current on its page and below it (Holodeck on /holodeck/control), except a link to the parent's
 * own page (AI overview, /ai): every page under /ai would match it, so it matches exactly.
 */
export const isChildActive = (page: string, parent: NavLink, child: NavLink) =>
  child.path === parent.path ? page === child.path : isActive(page, child.path);
