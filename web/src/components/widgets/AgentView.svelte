<script lang="ts">
  /**
   * "What an agent sees": a floating toggle that opens this page's Markdown twin (the file served to
   * `Accept: text/markdown` and linked as rel=alternate), with Rendered / Source tabs, copy and download.
   */
  import { onMount, tick } from 'svelte';

  let { lang }: { lang: 'en' | 'pt' } = $props();
  const pt = lang === 'pt';
  const L = pt
    ? { toggle: 'Ver como um agente', title: 'Visão do agente', rendered: 'Renderizado', source: 'Fonte', copy: 'Copiar', copied: 'Copiado', download: 'Baixar .md', close: 'Fechar', loading: 'carregando…', missing: 'Esta página não tem uma versão em Markdown.', hint: 'O que agentes de IA recebem com Accept: text/markdown' }
    : { toggle: 'View as an agent', title: 'Agent view', rendered: 'Rendered', source: 'Source', copy: 'Copy', copied: 'Copied', download: 'Download .md', close: 'Close', loading: 'loading…', missing: 'This page has no Markdown twin.', hint: 'What AI agents get with Accept: text/markdown' };

  let open = $state(false);
  let tab = $state<'rendered' | 'source'>('rendered');
  let md = $state<string | null>(null);
  let url = $state('');
  let failed = $state(false);
  let copied = $state(false);
  let panel: HTMLDivElement | undefined = $state();

  async function toggle() {
    open = !open;
    if (!open) return;
    window.dispatchEvent(new CustomEvent('nimbos:panel', { detail: 'agent' }));
    url = document.querySelector<HTMLLinkElement>('link[rel="alternate"][type="text/markdown"]')?.getAttribute('href') ?? '';
    md = null; failed = false;
    try {
      const res = await fetch(url, { headers: { accept: 'text/markdown' } });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('markdown')) throw new Error(String(res.status));
      md = await res.text();
    } catch {
      failed = true;
    }
    await tick();
    panel?.focus();
  }

  // The dock's terminal sheet opens it with `nimbos:agent`; another floating panel opening closes it (they share a corner).
  onMount(() => {
    const show = () => { if (!open) toggle(); };
    const other = (e: Event) => { if ((e as CustomEvent).detail !== 'agent') open = false; };
    window.addEventListener('nimbos:agent', show);
    window.addEventListener('nimbos:panel', other);
    return () => { window.removeEventListener('nimbos:agent', show); window.removeEventListener('nimbos:panel', other); };
  });

  async function copy() {
    if (!md) return;
    await navigator.clipboard.writeText(md);
    copied = true;
    setTimeout(() => (copied = false), 1400);
  }

  function download() {
    if (!md) return;
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })),
      download: (url.split('/').pop() || 'page.md'),
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); // revoking synchronously can cancel the download (Safari, Firefox)
  }

  // A small renderer for the Markdown this site emits: front matter, headings, lists, code, links, bold, inline code.
  // Everything is escaped first, quotes included, so no text can leave an attribute; links must be http(s) or a
  // same-site path ("//host" is another site).
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/(?![\/\\])[^\s)]*)\)/g, '<a href="$2">$1</a>')
      .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2">$2</a>');
  function render(src: string) {
    const out: string[] = [];
    const body = src.replace(/^---\n([\s\S]*?)\n---\n/, (_, meta: string) => {
      out.push(`<dl class="fm">${meta.split('\n').map((l) => { const i = l.indexOf(':'); return `<div><dt>${esc(l.slice(0, i))}</dt><dd>${esc(l.slice(i + 1).trim().replace(/^"|"$/g, ''))}</dd></div>`; }).join('')}</dl>`);
      return '';
    });
    let list: 'ul' | 'ol' | null = null, code = false, para: string[] = [];
    const flush = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; };
    const close = () => { if (list) out.push(`</${list}>`); list = null; };
    for (const line of body.split('\n')) {
      if (line.startsWith('```')) { flush(); close(); out.push(code ? '</code></pre>' : '<pre><code>'); code = !code; continue; }
      if (code) { out.push(esc(line) + '\n'); continue; }
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      const li = line.match(/^\s*[-*]\s+(.*)$/), oli = line.match(/^\s*\d+\.\s+(.*)$/);
      if (h) { flush(); close(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
      else if (li || oli) {
        flush();
        const kind = li ? 'ul' : 'ol';
        if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
        out.push(`<li>${inline((li ?? oli)![1])}</li>`);
      } else if (!line.trim()) { flush(); close(); }
      else para.push(line.trim());
    }
    flush(); close();
    return out.join('');
  }
</script>

<button class="agent-fab mono" type="button" aria-expanded={open} aria-label={`LLM-READY — ${L.toggle}`} title={L.toggle} onclick={toggle}>
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M12 3v3M7 9h10a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3Z"/><circle cx="9.5" cy="13.5" r="1.2" fill="currentColor"/><circle cx="14.5" cy="13.5" r="1.2" fill="currentColor"/><path d="M2 13v2M22 13v2" stroke="currentColor" stroke-width="1.6"/></svg>
  <span class="agent-fab__badge">LLM-READY</span>
</button>

{#if open}
  <div class="agent" role="dialog" aria-label={L.title} tabindex="-1" bind:this={panel} onkeydown={(e) => e.key === 'Escape' && (open = false)}>
    <header class="agent__head">
      <div>
        <p class="agent__title mono">{L.title} <span class="chip chip--accent">LLM-READY</span></p>
        <p class="agent__hint">{L.hint} · <a href={url}>{url}</a></p>
      </div>
      <button class="agent__close" type="button" aria-label={L.close} onclick={() => (open = false)}>×</button>
    </header>
    <div class="agent__bar">
      <div class="agent__tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'rendered'} class="mono" onclick={() => (tab = 'rendered')}>{L.rendered}</button>
        <button role="tab" aria-selected={tab === 'source'} class="mono" onclick={() => (tab = 'source')}>{L.source}</button>
      </div>
      <div class="agent__actions">
        <button class="mono" type="button" onclick={copy} disabled={!md}>{copied ? L.copied : L.copy}</button>
        <button class="mono" type="button" onclick={download} disabled={!md}>{L.download}</button>
      </div>
    </div>
    <div class="agent__body" role="tabpanel" tabindex="0">
      {#if failed}<p class="muted">{L.missing}</p>
      {:else if md === null}<p class="muted mono">{L.loading}</p>
      {:else if tab === 'source'}<pre class="agent__src">{md}</pre>
      {:else}<div class="agent__md">{@html render(md)}</div>{/if}
    </div>
  </div>
{/if}

<style>
  /* One of the three buttons in the desktop pill (.fab-dock in global.css); hidden below 1080px. */
  .agent-fab {
    height: 44px; padding: 0 0.95rem; display: flex; align-items: center; gap: 0.55rem; border-radius: 999px; color: var(--accent);
    transition: background 0.2s, color 0.2s;
  }
  .agent-fab[aria-expanded='true'] { background: rgb(0 255 65 / 0.1); } @media (hover: hover) { .agent-fab:hover { background: rgb(0 255 65 / 0.1); } }
  .agent-fab__badge { font-size: 0.62rem; letter-spacing: 0.14em; }
  .agent {
    position: fixed; right: 1.25rem; bottom: 5.4rem; z-index: 61; width: min(560px, calc(100vw - 2.5rem)); max-height: min(70svh, 640px);
    display: grid; grid-template-rows: auto auto 1fr; border: 1px solid var(--line-strong, var(--line)); border-radius: 16px;
    background: rgb(1 8 3 / 0.97); backdrop-filter: blur(12px); box-shadow: 0 30px 80px rgb(0 0 0 / 0.6); overflow: hidden; outline: none;
    animation: agent-in 0.28s var(--ease-out);
  }
  @keyframes agent-in { from { opacity: 0; transform: translateY(10px); } }
  .agent__head { display: flex; justify-content: space-between; gap: 1rem; padding: 0.8rem 1rem; border-bottom: 1px solid var(--line); }
  .agent__title { font-size: 0.82rem; color: var(--fg); display: flex; align-items: center; gap: 0.6rem; }
  .agent__hint { font-size: 0.7rem; color: var(--muted); margin-top: 0.2rem; }
  .agent__hint a { color: var(--accent); }
  .agent__close { font-size: 1.3rem; color: var(--muted); align-self: start; }
  @media (hover: hover) { .agent__close:hover { color: var(--accent); } }
  .agent__bar { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; padding: 0.5rem 1rem; border-bottom: 1px solid var(--line); }
  .agent__tabs, .agent__actions { display: flex; gap: 0.35rem; }
  .agent__bar button { font-size: 0.7rem; padding: 0.35rem 0.65rem; border-radius: 8px; border: 1px solid var(--line); color: var(--fg-2); }
  @media (hover: hover) { .agent__bar button:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); } }
  .agent__tabs button[aria-selected='true'] { background: var(--accent); border-color: var(--accent); color: #031003; }
  .agent__body { overflow: auto; padding: 1rem; font-size: 0.84rem; }
  .agent__src { white-space: pre-wrap; word-break: break-word; font-family: var(--font-mono); font-size: 0.72rem; color: var(--fg-2); }
  .agent__md :global(h1) { font-size: 1.2rem; margin: 0.4rem 0 0.6rem; }
  .agent__md :global(h2) { font-size: 1rem; margin: 1rem 0 0.4rem; color: var(--accent); }
  .agent__md :global(h3) { font-size: 0.9rem; margin: 0.8rem 0 0.3rem; }
  .agent__md :global(p), .agent__md :global(li) { color: var(--fg-2); line-height: 1.55; }
  .agent__md :global(p) { margin: 0.4rem 0; }
  .agent__md :global(ul), .agent__md :global(ol) { padding-left: 1.1rem; margin: 0.4rem 0; }
  .agent__md :global(a) { color: var(--accent); text-decoration: underline; word-break: break-all; }
  .agent__md :global(code) { font-family: var(--font-mono); font-size: 0.78em; }
  .agent__md :global(pre) { background: var(--bg-1); padding: 0.6rem; border-radius: 8px; overflow: auto; }
  .agent__md :global(.fm) { font-family: var(--font-mono); font-size: 0.68rem; border: 1px dashed var(--line); border-radius: 8px; padding: 0.5rem 0.7rem; display: grid; gap: 0.1rem; }
  .agent__md :global(.fm div) { display: grid; grid-template-columns: 100px 1fr; gap: 0.6rem; }
  .agent__md :global(.fm dt) { color: var(--accent); }
  .agent__md :global(.fm dd) { margin: 0; color: var(--muted); }
  /* Phones and tablets: opened from the dock, it rises above it, edge to edge. */
  @media (max-width: 1080px) {
    .agent { left: 0.5rem; right: 0.5rem; width: auto; bottom: calc(var(--dock-h) + var(--safe-b) + 0.5rem); max-height: calc(100dvh - var(--dock-h) - var(--safe-b) - var(--header-h) - 1.5rem); }
    .agent__close { width: 44px; height: 44px; margin: -0.5rem -0.6rem 0 0; }
    .agent__bar { flex-wrap: wrap; }
    .agent__bar button { min-height: 36px; }
  }
  @media print { .agent-fab, .agent { display: none; } }
  @media (prefers-reduced-motion: reduce) { .agent { animation: none; } }
</style>
