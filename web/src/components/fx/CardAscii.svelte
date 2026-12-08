<script lang="ts">
  // Text that decodes from random glyphs when it scrolls in or is hovered.
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from '../../lib/fx/loop';
  let { text, as = 'span', class: cls = '' }: { text: string; as?: string; class?: string } = $props();
  let el: HTMLElement;
  let shown = $state(text);
  const glyphs = '!<>-_\\/[]{}—=+*^?#01';

  function scramble() {
    if (prefersReducedMotion()) return;
    let frame = 0;
    const total = 22;
    const tick = () => {
      frame++;
      shown = text.split('').map((c, i) => (c === ' ' || frame / total > i / text.length ? c : glyphs[Math.floor(Math.random() * glyphs.length)])).join('');
      if (frame < total) requestAnimationFrame(tick); else shown = text;
    };
    tick();
  }

  onMount(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { scramble(); io.disconnect(); } });
    io.observe(el);
    const host = el.closest('a, .card') ?? el;
    host.addEventListener('pointerenter', scramble);
    return () => { io.disconnect(); host.removeEventListener('pointerenter', scramble); };
  });
</script>

<svelte:element this={as} bind:this={el} class={cls}><span class="sr-only">{text}</span><span aria-hidden="true">{shown}</span></svelte:element>
