<script lang="ts">
  /**
   * Ask Natan: a terminal-style chat that streams answers from POST /api/ask (Server-Sent Events).
   * Only rendered when PUBLIC_ASK_ENABLED=true (see Base.astro); phase 1 ships without it.
   * Opens from the floating ">_ ask" button, any [data-ask-open] element, or a `nimbos:ask` event.
   */
  import { onMount, tick } from 'svelte';

  let { lang }: { lang: 'en' | 'pt' } = $props();
  const pt = lang === 'pt';
  const L = pt
    ? {
        fab: 'perguntar', title: 'Pergunte ao Natan', sub: 'IA com respostas só do conteúdo deste site',
        placeholder: 'Pergunte sobre experiência, projetos, disponibilidade…', send: 'Enviar', close: 'Fechar',
        thinking: 'consultando registros', sources: 'fontes', error: 'Não foi possível responder agora. Tente de novo em instantes.',
        limited: 'Limite atingido. Tente mais tarde ou use a página de contato.', busyNow: 'Muita gente perguntando agora. Tente de novo em um minuto.',
        unverified: 'não verificado nas fontes — confirme em /pt/contact',
        disclaimer: 'Respostas geradas por IA (API da Anthropic) só a partir do conteúdo do site; podem conter erros. As perguntas não são armazenadas.',
        suggestions: ['O que o Natan faz no Itaú?', 'Quais ferramentas de IA ele usa?', 'Ele tem experiência com Kafka?', 'Ele está aberto a novas vagas?'],
      }
    : {
        fab: 'ask', title: 'Ask Natan', sub: 'AI that answers only from this site’s content',
        placeholder: 'Ask about experience, projects, availability…', send: 'Send', close: 'Close',
        thinking: 'checking the records', sources: 'sources', error: 'Couldn’t answer right now. Try again in a moment.',
        limited: 'Limit reached. Try again later or use the contact page.', busyNow: 'Lots of questions right now. Try again in a minute.',
        unverified: 'not verified against the sources — confirm via /contact',
        disclaimer: 'AI-generated (Anthropic API) only from this site’s content; it can make mistakes. Questions are not stored.',
        suggestions: ['What does Natan do at Itaú?', 'Which AI tools does he use?', 'Does he have Kafka experience?', 'Is he open to new roles?'],
      };

  // quote: the passage the answer cites, copied verbatim from the page by the API.
  type Citation = { title: string; url: string; quote: string };
  // sig: the API's signature of an answer. It is sent back with the history; assistant turns without it are ignored.
  // grounded: false when the answer failed the API's grounding check; it is then labelled unverified.
  type Msg = { role: 'user' | 'assistant'; text: string; citations?: Citation[]; meta?: string; error?: boolean; sig?: string; grounded?: boolean };

  /** Splits an answer into text and citation markers ([1], [2]…) so markers render as links to their source. */
  const parts = (text: string) => text.split(/(\[\d{1,2}\])/).filter(Boolean).map((p) => {
    const n = /^\[(\d{1,2})\]$/.exec(p);
    return n ? { cite: Number(n[1]) } : { text: p };
  });

  let open = $state(false);
  let busy = $state(false);
  let input = $state('');
  let messages = $state<Msg[]>([]);
  let inputEl: HTMLInputElement | undefined = $state();
  let logEl: HTMLDivElement | undefined = $state();

  async function show() {
    open = true;
    window.dispatchEvent(new CustomEvent('nimbos:panel', { detail: 'ask' }));
    await tick();
    inputEl?.focus();
  }

  onMount(() => {
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest('[data-ask-open]')) { e.preventDefault(); show(); }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && open) open = false; };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('nimbos:ask', show);
    // Another floating panel opening closes this one: they share the same corner.
    const other = (e: Event) => { if ((e as CustomEvent).detail !== 'ask') open = false; };
    window.addEventListener('nimbos:panel', other);
    return () => {
      window.removeEventListener('nimbos:panel', other);
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('nimbos:ask', show);
    };
  });

  const scroll = async () => { await tick(); logEl?.scrollTo({ top: logEl.scrollHeight }); };

  async function ask(question: string) {
    question = question.trim();
    if (!question || busy) return;
    busy = true;
    input = '';
    const history = messages.filter((m) => !m.error).slice(-6).map((m) => ({ role: m.role, text: m.text, sig: m.sig }));
    messages.push({ role: 'user', text: question });
    messages.push({ role: 'assistant', text: '' });
    const answer = messages[messages.length - 1];
    scroll();
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ question, lang, history }),
      });
      if (!res.ok || !res.body) {
        answer.error = true;
        answer.text = res.status === 429 ? L.limited : L.error;
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          let event = 'message', data = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5);
          }
          if (!data) continue;
          const payload = JSON.parse(data);
          if (event === 'token') { answer.text += payload.t; scroll(); }
          else if (event === 'done') {
            answer.citations = payload.citations;
            answer.sig = payload.sig;
            answer.grounded = payload.grounded;
            answer.meta = `${(payload.latencyMs / 1000).toFixed(1)} s · $${payload.costUsd.toFixed(4)} · ${payload.model}`;
          } else if (event === 'error') { answer.error = true; answer.text = payload.code === 'busy' ? L.busyNow : L.error; }
        }
      }
    } catch {
      answer.error = true;
      answer.text = L.error;
    } finally {
      busy = false;
      scroll();
      inputEl?.focus();
    }
  }
</script>

<button class="ask-fab mono" type="button" aria-haspopup="dialog" aria-expanded={open} onclick={() => (open ? (open = false) : show())}>
  <span aria-hidden="true">&gt;_</span> {L.fab}
</button>

{#if open}
  <div class="ask" role="dialog" aria-modal="false" aria-label={L.title}>
    <header class="ask__head">
      <span class="ask__dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <div>
        <p class="ask__title mono">{L.title}</p>
        <p class="ask__sub">{L.sub}</p>
      </div>
      <button class="ask__close" type="button" aria-label={L.close} onclick={() => (open = false)}>×</button>
    </header>

    <!-- aria-busy while streaming: screen readers announce the finished answer, not every token. -->
    <div class="ask__log" bind:this={logEl} aria-live="polite" aria-busy={busy}>
      {#if messages.length === 0}
        <ul class="ask__suggest">
          {#each L.suggestions as s}
            <li><button type="button" class="mono" onclick={() => ask(s)}>&gt; {s}</button></li>
          {/each}
        </ul>
      {/if}
      {#each messages as m, i (i)}
        <div class={['ask__msg', `is-${m.role}`, { 'is-error': m.error }]}>
          {#if m.role === 'user'}
            <p class="mono"><span class="ask__prompt">&gt;</span> {m.text}</p>
          {:else}
            <p class="ask__text">{#if m.error}{m.text}{:else}{#each parts(m.text) as p}{#if 'cite' in p}{@const c = m.citations?.[p.cite - 1]}<sup class="ask__mark mono">{#if c}<a href={c.url} title={c.quote}>{p.cite}</a>{:else}{p.cite}{/if}</sup>{:else}{p.text}{/if}{/each}{/if}{#if busy && i === messages.length - 1}<span class="caret" aria-hidden="true"></span>{/if}</p>
            {#if busy && i === messages.length - 1 && !m.text}<p class="ask__thinking mono">{L.thinking}…</p>{/if}
            {#if m.citations?.length}
              <p class="ask__cites mono">{L.sources}: {#each m.citations as c, j}<a href={c.url} title={c.quote}>[{j + 1}] {c.title}</a>{/each}</p>
            {/if}
            {#if m.grounded === false}<p class="ask__unverified mono">⚠ {L.unverified}</p>{/if}
            {#if m.meta}<p class="ask__meta mono">{m.meta}</p>{/if}
          {/if}
        </div>
      {/each}
    </div>

    <form class="ask__form" onsubmit={(e) => { e.preventDefault(); ask(input); }}>
      <span class="ask__prompt mono" aria-hidden="true">&gt;_</span>
      <input bind:this={inputEl} bind:value={input} maxlength="500" placeholder={L.placeholder} aria-label={L.placeholder} disabled={busy} />
      <button type="submit" class="mono" disabled={busy || !input.trim()}>{L.send}</button>
    </form>
    <p class="ask__disclaimer">{L.disclaimer}</p>
  </div>
{/if}

<style>
  /* One of the three buttons in the desktop pill (.fab-dock in global.css); hidden below 1080px. */
  .ask-fab {
    height: 44px; padding: 0 1.05rem; border-radius: 999px; color: var(--accent); font-size: 0.8rem; letter-spacing: 0.08em;
    border: 1px solid rgb(0 255 65 / 0.35); background: rgb(0 255 65 / 0.06); transition: background 0.2s, border-color 0.2s;
  }
  .ask-fab[aria-expanded='true'] { background: rgb(0 255 65 / 0.14); border-color: var(--accent); } @media (hover: hover) { .ask-fab:hover { background: rgb(0 255 65 / 0.14); border-color: var(--accent); } }
  .ask {
    position: fixed; right: 1.25rem; bottom: 5.4rem; z-index: 61; width: min(420px, calc(100vw - 2.5rem)); max-height: min(620px, calc(100svh - 7rem));
    display: grid; grid-template-rows: auto 1fr auto auto; border: 1px solid var(--line-strong, var(--line)); border-radius: 16px;
    background: rgb(1 8 3 / 0.96); backdrop-filter: blur(12px); box-shadow: 0 30px 80px rgb(0 0 0 / 0.6), 0 0 0 1px rgb(0 255 65 / 0.06);
    overflow: hidden; animation: ask-in 0.28s var(--ease-out);
  }
  @keyframes ask-in { from { opacity: 0; transform: translateY(10px) scale(0.98); } }
  .ask__head { display: grid; grid-template-columns: auto 1fr auto; gap: 0.8rem; align-items: center; padding: 0.8rem 1rem; border-bottom: 1px solid var(--line); }
  .ask__dots { display: flex; gap: 5px; }
  .ask__dots i { width: 9px; height: 9px; border-radius: 50%; background: var(--accent-deep, #15803d); }
  .ask__dots i:first-child { background: var(--accent); }
  .ask__title { color: var(--fg); font-size: 0.82rem; }
  .ask__sub { color: var(--muted); font-size: 0.72rem; }
  .ask__close { font-size: 1.3rem; line-height: 1; color: var(--muted); padding: 0.2rem 0.4rem; }
  @media (hover: hover) { .ask__close:hover { color: var(--accent); } }
  .ask__log { overflow-y: auto; padding: 1rem; display: grid; gap: 0.9rem; align-content: start; font-size: 0.88rem; }
  .ask__suggest { list-style: none; padding: 0; display: grid; gap: 0.4rem; }
  .ask__suggest button { width: 100%; text-align: left; padding: 0.55rem 0.7rem; border: 1px solid var(--line); border-radius: 10px; color: var(--fg-2); font-size: 0.76rem; transition: border-color 0.2s, color 0.2s; }
  @media (hover: hover) { .ask__suggest button:hover { border-color: var(--accent); color: var(--accent); } }
  .ask__msg.is-user p { color: var(--accent-soft, var(--accent)); font-size: 0.8rem; }
  .ask__prompt { color: var(--accent); }
  .ask__text { color: var(--fg); white-space: pre-wrap; line-height: 1.55; }
  .is-error .ask__text { color: #fca5a5; }
  .ask__thinking { color: var(--muted); font-size: 0.72rem; }
  .ask__cites { margin-top: 0.4rem; font-size: 0.68rem; color: var(--muted); display: flex; flex-wrap: wrap; gap: 0.3rem 0.7rem; }
  .ask__cites a { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
  .ask__mark { font-size: 0.68em; margin-left: 1px; color: var(--accent); }
  .ask__mark a { color: inherit; text-decoration: none; }
  @media (hover: hover) { .ask__mark a:hover { text-decoration: underline; } }
  .ask__unverified { margin-top: 0.3rem; font-size: 0.68rem; color: #fcd34d; }
  .ask__meta { margin-top: 0.25rem; font-size: 0.64rem; color: var(--muted); opacity: 0.8; }
  .ask__form { display: flex; align-items: center; gap: 0.5rem; padding: 0.7rem 0.8rem; border-top: 1px solid var(--line); }
  .ask__form input { flex: 1; min-width: 0; background: transparent; border: 0; outline: 0; color: var(--fg); font: inherit; font-size: 0.85rem; }
  .ask__form button { padding: 0.45rem 0.8rem; border-radius: 8px; background: var(--accent); color: #031003; font-size: 0.72rem; font-weight: 600; }
  .ask__form button:disabled { opacity: 0.4; }
  .ask__disclaimer { padding: 0 1rem 0.7rem; font-size: 0.64rem; color: var(--muted); }
  .caret { display: inline-block; width: 0.55em; height: 1em; margin-left: 2px; vertical-align: text-bottom; background: var(--accent); animation: caret 1.05s steps(1) infinite; }
  /* Phones and tablets: opened from the dock, it rises above it, edge to edge. */
  @media (max-width: 1080px) {
    .ask { left: 0.5rem; right: 0.5rem; width: auto; bottom: calc(var(--dock-h) + var(--safe-b) + 0.5rem); max-height: calc(100dvh - var(--dock-h) - var(--safe-b) - var(--header-h) - 1.5rem); }
  }
  @media (prefers-reduced-motion: reduce) { .ask { animation: none; } .caret { animation: none; } }
</style>
