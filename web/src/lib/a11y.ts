/**
 * Markdown tables scroll sideways on a phone (global.css: `.prose table`), so keyboard users must be able to focus one
 * to scroll it, as Shiki already allows for code blocks (axe: scrollable-region-focusable, e2e/a11y.spec.ts). Markdown
 * can't carry the attribute, so it's added here, after every navigation.
 */
function focusableTables() {
  document.querySelectorAll<HTMLTableElement>('.prose table:not([tabindex])').forEach((t) => (t.tabIndex = 0));
}

document.addEventListener('astro:page-load', focusableTables);
