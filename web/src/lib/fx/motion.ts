/**
 * Global motion controller: Lenis smooth scroll driven by the GSAP ticker,
 * ScrollTrigger reveals ([data-reveal], [data-reveal-item]), Matrix text decode
 * ([data-decrypt]), card cursor spotlight (.card / [data-spotlight]) and magnetic
 * buttons ([data-magnetic]). Survives Astro ClientRouter navigations.
 */
import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

import { randomGlyph } from './glyphs';
import { prefersReducedMotion as reduced } from './loop';

gsap.registerPlugin(ScrollTrigger);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let lenis: Lenis | null = null;
let ctx: gsap.Context | null = null;
const cleanups: Array<() => void> = [];

function initLenis() {
  if (lenis || reduced()) return;
  // allowNestedScroll: a wheel over something that scrolls on its own (the LLM-Ready panel, code blocks, the menu)
  // scrolls that element instead of the page. Without it Lenis swallows every wheel event (e2e/interactions.spec.ts).
  lenis = new Lenis({ lerp: 0.11, wheelMultiplier: 1, smoothWheel: true, allowNestedScroll: true });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis?.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  (window as any).__lenis = lenis;

  // In-page anchor links scroll smoothly through Lenis.
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest?.('a[href^="#"]') as HTMLAnchorElement | null;
    if (!a || !lenis) return;
    const id = a.getAttribute('href')!;
    if (id.length < 2) return;
    const el = document.querySelector(id);
    if (!el) return;
    e.preventDefault();
    lenis.scrollTo(el as HTMLElement, { offset: -90 });
  });
}

function initReveals() {
  ctx?.revert();
  ctx = gsap.context(() => {
    if (reduced()) return;

    gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach((el) => {
      const kind = el.dataset.reveal || 'up';
      const from: gsap.TweenVars =
        kind === 'clip'
          ? { clipPath: 'inset(0 0 100% 0)', y: 24, opacity: 0 }
          : kind === 'fade'
            ? { opacity: 0 }
            : { y: 40, opacity: 0 };
      gsap.fromTo(el, from, {
        clipPath: kind === 'clip' ? 'inset(0 0 0% 0)' : undefined,
        y: 0,
        opacity: 1,
        duration: 1.1,
        ease: 'expo.out',
        scrollTrigger: { trigger: el, start: 'top 88%', once: true },
      });
    });

    // Stagger children marked [data-reveal-item] inside a [data-reveal-group].
    gsap.utils.toArray<HTMLElement>('[data-reveal-group]').forEach((group) => {
      const items = group.querySelectorAll<HTMLElement>('[data-reveal-item]');
      gsap.fromTo(items, { y: 36, opacity: 0 }, {
        y: 0, opacity: 1, duration: 0.95, ease: 'expo.out', stagger: 0.08,
        scrollTrigger: { trigger: group, start: 'top 85%', once: true },
      });
    });
    // Loose items not in a group.
    gsap.utils.toArray<HTMLElement>('[data-reveal-item]').forEach((el) => {
      if (el.closest('[data-reveal-group]')) return;
      gsap.fromTo(el, { y: 30, opacity: 0 }, {
        y: 0, opacity: 1, duration: 0.9, ease: 'expo.out',
        scrollTrigger: { trigger: el, start: 'top 90%', once: true },
      });
    });

    // Parallax: [data-parallax="0.2"]
    gsap.utils.toArray<HTMLElement>('[data-parallax]').forEach((el) => {
      const speed = parseFloat(el.dataset.parallax || '0.15');
      gsap.to(el, {
        yPercent: -100 * speed,
        ease: 'none',
        scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true },
      });
    });

    // Split-line headline reveal: [data-split] wraps words.
    gsap.utils.toArray<HTMLElement>('[data-split]').forEach((el) => {
      if (!el.dataset.splitDone) {
        const text = (el.textContent || '').trim();
        // The whole sentence stays in the DOM for screen readers (aria-label on a heading is read inconsistently).
        el.innerHTML = `<span class="sr-only">${esc(text)}</span>` + text.split(/\s+/)
          .map((w) => `<span class="split-w" aria-hidden="true"><span class="split-i">${esc(w)}</span></span>`)
          .join(' ');
        el.dataset.splitDone = '1';
      }
      gsap.fromTo(el.querySelectorAll('.split-i'), { yPercent: 110 }, {
        yPercent: 0, duration: 1.2, ease: 'expo.out', stagger: 0.045, delay: parseFloat(el.dataset.split || '0'),
        scrollTrigger: { trigger: el, start: 'top 92%', once: true },
      });
    });
  });
  document.documentElement.classList.add('fx-ready');
}

/**
 * Matrix decode: characters cycle through glyphs and lock in left to right.
 * The final text sits in a visually hidden span while the noise is aria-hidden, so screen readers never hear it.
 */
function decrypt(el: HTMLElement) {
  const final = el.dataset.decryptText ?? el.textContent ?? '';
  el.dataset.decryptText = final;
  const chars = [...final];
  const duration = Math.min(1100, 280 + chars.length * 22);
  const start = performance.now();
  const tick = (now: number) => {
    const p = Math.min(1, (now - start) / duration);
    const locked = Math.floor(p * chars.length);
    let html = '';
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (i < locked || c === ' ' || c === '\n') html += esc(c);
      else html += `<span class="decrypt-glyph">${esc(randomGlyph())}</span>`;
    }
    el.innerHTML = `<span class="sr-only">${esc(final)}</span><span aria-hidden="true">${html}</span>`;
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = final;
  };
  requestAnimationFrame(tick);
}

function initDecrypt() {
  document.querySelectorAll<HTMLElement>('[data-decrypt]').forEach((el) => {
    if (reduced()) return;
    ScrollTrigger.create({ trigger: el, start: 'top 92%', once: true, onEnter: () => decrypt(el) });
    if (el.dataset.decrypt === 'hover') {
      const again = () => decrypt(el);
      const host = el.closest('a, button') ?? el;
      host.addEventListener('pointerenter', again);
      host.addEventListener('focus', again);
      cleanups.push(() => { host.removeEventListener('pointerenter', again); host.removeEventListener('focus', again); });
    }
  });
}

/** One delegated listener feeds --mx/--my to whatever card is under the pointer. */
let spotlightBound = false;
function initSpotlight() {
  if (spotlightBound || !window.matchMedia('(pointer: fine)').matches) return;
  spotlightBound = true;
  document.addEventListener('pointermove', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('.card, [data-spotlight]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
}

function initMagnetic() {
  while (cleanups.length) cleanups.pop()!();
  if (reduced() || !window.matchMedia('(pointer: fine)').matches) return;
  document.querySelectorAll<HTMLElement>('[data-magnetic]').forEach((el) => {
    const strength = parseFloat(el.dataset.magnetic || '0.35');
    const xTo = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'elastic.out(1, 0.4)' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'elastic.out(1, 0.4)' });
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      xTo((e.clientX - (r.left + r.width / 2)) * strength);
      yTo((e.clientY - (r.top + r.height / 2)) * strength);
    };
    const leave = () => { xTo(0); yTo(0); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    cleanups.push(() => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    });
  });
}

/**
 * After a navigation, Astro has already placed the page: top for a new page, the saved position on back/forward.
 * Sync Lenis to that instead of forcing the top, and honour #anchors (offset for the fixed header).
 */
function syncScroll() {
  if (!lenis) return;
  const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  if (target) lenis.scrollTo(target, { offset: -90, immediate: true, force: true });
  else lenis.scrollTo(window.scrollY, { immediate: true, force: true });
}

function onPageLoad() {
  initLenis();
  syncScroll();
  initReveals();
  initMagnetic();
  initDecrypt();
  initSpotlight();
  requestAnimationFrame(() => ScrollTrigger.refresh());
}

document.addEventListener('astro:page-load', onPageLoad);
document.addEventListener('astro:before-swap', () => {
  ctx?.revert();
  ctx = null;
  ScrollTrigger.getAll().forEach((t) => t.kill());
});
