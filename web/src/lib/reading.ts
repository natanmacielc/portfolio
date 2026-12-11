/**
 * Articles ([data-read-progress]: blog posts, case studies) get a thin progress line along the bottom of the header:
 * how much of the article is behind you. Decorative (aria-hidden); updated once per frame while scrolling.
 */
let article: HTMLElement | null = null;
let bar: HTMLElement | null = null;
let queued = false;

function paint() {
  queued = false;
  if (!article || !bar) return;
  const r = article.getBoundingClientRect();
  const total = r.height - innerHeight * 0.6;
  const done = total > 0 ? Math.min(1, Math.max(0, -r.top / total)) : 1;
  bar.style.transform = `scaleX(${done})`;
}

window.addEventListener('scroll', () => { if (article && !queued) { queued = true; requestAnimationFrame(paint); } }, { passive: true });

document.addEventListener('astro:page-load', () => {
  article = document.querySelector<HTMLElement>('[data-read-progress]');
  const header = document.querySelector<HTMLElement>('[data-header]');
  bar = null;
  if (!article || !header) return;
  bar = header.appendChild(document.createElement('div'));
  bar.className = 'read-progress';
  bar.setAttribute('aria-hidden', 'true');
  paint();
});
