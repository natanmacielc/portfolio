<script lang="ts">
  import { onMount } from 'svelte';
  type Labels = Record<string, string>;
  let { labels, budgets, interests }: { labels: Labels; budgets: string[]; interests: { id: string; label: string }[] } = $props();

  let name = $state(''); let email = $state(''); let company = $state(''); let message = $state('');
  let budget = $state(budgets[0]);
  let picked = $state<string[]>([]);
  let website = $state(''); // honeypot
  let status = $state<'idle' | 'sending' | 'sent' | 'error'>('idle');
  let error = $state('');
  /** Server field name (HireRequest) → localized message, from the problem+json `errors` array. */
  let invalid = $state<Record<string, string>>({});
  // One key per draft: retries and double-clicks send one email, not two. Editing the draft makes it a new message,
  // so it gets a new key (the API refuses a key reused with a different body).
  const newKey = () => (typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
  let idemKey = newKey();
  let sentBody = '';
  let formEl = $state<HTMLFormElement>();
  let sentEl = $state<HTMLDivElement>();
  const TIMEOUT_MS = 15000;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  onMount(() => {
    const pre = new URLSearchParams(location.search).get('interest');
    if (pre && interests.some((i) => i.id === pre)) picked = [pre];
  });

  const toggle = (id: string) => (picked = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (status === 'sending') return;
    status = 'sending'; error = ''; invalid = {};
    const body = JSON.stringify({
      name, contact: email, company: company || undefined,
      brief: message, budget, interests: picked, agent: 'website', website,
    });
    if (body !== sentBody) { idemKey = newKey(); sentBody = body; }
    try {
      let res = await post(body);
      // 409: the same message is still being sent (a double click, a slow network). Ask once more shortly.
      if (res.status === 409) { await wait(2000); res = await post(body); }
      // 422: this key was used for a different message. A fresh key makes this one a new message.
      if (res.status === 422 && (await res.clone().json().catch(() => ({}))).code === 'idempotency_key_reused') {
        idemKey = newKey(); res = await post(body);
      }
      if (!res.ok) {
        status = 'error';
        error = await problemMessage(res);
        focusFirstInvalid();
        return;
      }
      status = 'sent';
      queueMicrotask(() => sentEl?.focus());
    } catch {
      status = 'error';
      error = labels.error; // network failure or timeout
    }
  }

  function post(body: string): Promise<Response> {
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    return fetch('/api/hire', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
      body, signal,
    });
  }

  function focusFirstInvalid() {
    queueMicrotask(() => formEl?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }

  /** The API's problem+json details are in English and technical: turn them into a message for this visitor. */
  async function problemMessage(res: Response): Promise<string> {
    if (res.status === 429) {
      const minutes = Math.max(1, Math.ceil(Number(res.headers.get('retry-after') ?? 60) / 60));
      return labels.rateLimited.replace('{min}', String(minutes));
    }
    if (res.status === 400) {
      const body = await res.json().catch(() => ({}));
      for (const e of body.errors ?? []) invalid[e.field] = e.field === 'brief' ? labels.briefInvalid : labels.fieldInvalid;
      if (Object.keys(invalid).length) return labels.checkFields;
    }
    return labels.error;
  }

  const describe = (field: string) => (invalid[field] ? `err-${field}` : undefined);
</script>

{#if status === 'sent'}
  <div class="sent" role="status" tabindex="-1" bind:this={sentEl}>
    <pre aria-hidden="true">{`  ┌─────────────┐
  │  200 OK  ✓  │
  └─────────────┘`}</pre>
    <h2>{labels.sentTitle}</h2>
    <p>{labels.sentBody}</p>
  </div>
{:else}
  <form class="form" onsubmit={submit} novalidate={false} bind:this={formEl}>
    <div class="row">
      <label>{labels.name} *<input required maxlength="120" autocomplete="name" autocapitalize="words" enterkeyhint="next" bind:value={name} aria-invalid={!!invalid.name} aria-describedby={describe('name')} />
        {#if invalid.name}<span class="field-err" id="err-name">{invalid.name}</span>{/if}</label>
      <label>{labels.email} *<input required type="email" maxlength="200" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" enterkeyhint="next" bind:value={email} aria-invalid={!!invalid.contact} aria-describedby={describe('contact')} />
        {#if invalid.contact}<span class="field-err" id="err-contact">{invalid.contact}</span>{/if}</label>
    </div>
    <label>{labels.company}<input maxlength="120" autocomplete="organization" enterkeyhint="next" bind:value={company} aria-invalid={!!invalid.company} aria-describedby={describe('company')} />
      {#if invalid.company}<span class="field-err" id="err-company">{invalid.company}</span>{/if}</label>
    <fieldset>
      <legend>{labels.budget}</legend>
      <div class="chips">
        {#each budgets as b}
          <label class="pick" class:on={budget === b}><input type="radio" name="budget" value={b} bind:group={budget} />{b}</label>
        {/each}
      </div>
    </fieldset>
    <fieldset>
      <legend>{labels.interest}</legend>
      <div class="chips">
        {#each interests as i}
          <label class="pick" class:on={picked.includes(i.id)}><input type="checkbox" checked={picked.includes(i.id)} onchange={() => toggle(i.id)} />{i.label}</label>
        {/each}
      </div>
    </fieldset>
    <label>{labels.message} *<textarea required rows="6" minlength="10" maxlength="4000" bind:value={message} placeholder={labels.placeholder} aria-invalid={!!invalid.brief} aria-describedby={describe('brief')}></textarea>
      {#if invalid.brief}<span class="field-err" id="err-brief">{invalid.brief}</span>{/if}</label>
    <label class="hp" aria-hidden="true">Website<input tabindex="-1" autocomplete="off" bind:value={website} /></label>
    {#if status === 'error'}<p class="err" role="alert">{error}</p>{/if}
    <div class="actions">
      <button class="btn btn-primary" type="submit" disabled={status === 'sending'}>{status === 'sending' ? labels.sending : labels.send}</button>
      <span class="mono muted small">Idempotency-Key: {idemKey.slice(0, 8)}…</span>
    </div>
  </form>
{/if}

<style>
  .form { display: grid; gap: var(--space-5); }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4); }
  label { display: grid; gap: 0.45rem; font-size: 0.85rem; color: var(--fg-2); }
  input:not([type='radio']):not([type='checkbox']), textarea {
    width: 100%; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 0.8rem 0.95rem; font-size: 1rem; color: var(--fg);
    transition: border-color 0.2s, box-shadow 0.2s; resize: vertical;
  }
  input:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px rgb(0 255 65 / 0.15); }
  fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 0.6rem; }
  legend { font-size: 0.85rem; color: var(--fg-2); margin-bottom: 0.6rem; }
  .pick { display: inline-flex; flex-direction: row; align-items: center; padding: 0.45rem 0.9rem; border: 1px solid var(--line-2); border-radius: 999px; cursor: pointer; font-size: 0.85rem; transition: all 0.2s; }
  .pick input { position: absolute; opacity: 0; pointer-events: none; }
  @media (hover: hover) { .pick:hover { border-color: var(--fg-2); color: var(--fg); } }
  .pick.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  .pick:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .hp { position: absolute; left: -9999px; }
  .actions { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; }
  @media (max-width: 600px) { .actions .btn { width: 100%; justify-content: center; } }
  .small { font-size: 0.7rem; }
  .err, .field-err { color: #ff8d8d; font-size: 0.85rem; }
  .field-err { font-size: 0.78rem; }
  [aria-invalid='true'] { border-color: #ff8d8d !important; }
  .sent { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-6); display: grid; gap: var(--space-3); animation: sent-in 0.6s var(--ease-out); }
  .sent pre { color: var(--ok); font-family: var(--font-mono); margin: 0; }
  .sent h2 { font-size: var(--step-3); }
  @keyframes sent-in { from { opacity: 0; transform: scale(0.97); } }
  @media (max-width: 640px) { .row { grid-template-columns: 1fr; } }
</style>
