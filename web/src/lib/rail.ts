/**
 * Rails ([data-rail], styled by .rail in global.css) are a swipeable row of cards on a phone. Each gets a thin
 * progress bar under it that shows how far along the row you are (decorative: the cards themselves are reachable by
 * swipe and by Tab). On touch screens, a card that comes into view is marked .is-seen once, which plays the sweep a
 * mouse would trigger on hover.
 */
const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-seen'); seen!.unobserve(e.target); }
}, { threshold: 0.6 });

function initRails() {
  for (const rail of document.querySelectorAll<HTMLElement>('[data-rail]')) {
    if (rail.dataset.railReady) continue;
    rail.dataset.railReady = '1';
    const bar = document.createElement('div');
    bar.className = 'rail-bar';
    bar.setAttribute('aria-hidden', 'true');
    const fill = bar.appendChild(document.createElement('span'));
    rail.after(bar);
    const update = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      bar.hidden = max <= 4;
      if (bar.hidden) return;
      const frac = rail.clientWidth / rail.scrollWidth;
      fill.style.width = `${frac * 100}%`;
      fill.style.transform = `translateX(${(rail.scrollLeft / max) * (1 / frac - 1) * 100}%)`;
    };
    rail.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(rail);
    update();
    if (seen && matchMedia('(hover: none)').matches) for (const card of rail.children) seen.observe(card);
  }
}

/**
 * A strip that scrolls sideways only on small screens ([data-scroll-x], e.g. a skills row) can be scrolled with the
 * keyboard there: it takes focus while it overflows, and stops being a Tab stop when it fits (desktop).
 */
const strips = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const el = target as HTMLElement;
    if (el.scrollWidth > el.clientWidth + 1) el.tabIndex = 0;
    else el.removeAttribute('tabindex');
  }
});

/** <details data-open-wide> are always open on wide screens; on a phone they stay folded (their summary shows there). */
const wide = matchMedia('(min-width: 761px)');
const openWide = () => { if (wide.matches) document.querySelectorAll<HTMLDetailsElement>('details[data-open-wide]').forEach((d) => (d.open = true)); };
wide.addEventListener('change', openWide);

document.addEventListener('astro:page-load', () => {
  initRails();
  openWide();
  document.querySelectorAll('[data-scroll-x]').forEach((el) => strips?.observe(el));
});
