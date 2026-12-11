<script lang="ts">
  let { lang, placeholder, label, done }: { lang: string; placeholder: string; label: string; done: string } = $props();
  const uid = $props.id();
  let email = $state('');
  let status = $state<'idle' | 'sending' | 'done' | 'error'>('idle');
  let message = $state('');
  const pt = lang === 'pt';
  const L = pt
    ? { email: 'E-mail', invalid: 'Confira o endereço de e-mail.', limited: 'Muitas tentativas. Tente de novo em {min} min.', error: 'Não foi possível inscrever agora. Tente de novo mais tarde.' }
    : { email: 'Email', invalid: 'Check the email address.', limited: 'Too many attempts. Try again in {min} min.', error: "Couldn't subscribe right now. Please try again later." };

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (status === 'sending') return;
    status = 'sending';
    try {
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, lang }),
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
      });
      if (res.ok) { status = 'done'; return; }
      status = 'error';
      // The API's problem details are English and technical: show this visitor's language instead.
      if (res.status === 429) {
        const min = Math.max(1, Math.ceil(Number(res.headers.get('retry-after') ?? 60) / 60));
        message = L.limited.replace('{min}', String(min));
      } else message = res.status === 400 ? L.invalid : L.error;
    } catch {
      status = 'error';
      message = L.error;
    }
  }
</script>

<form class="signup" onsubmit={submit}>
  <label class="sr-only" for="signup-email-{uid}">{L.email}</label>
  <input id="signup-email-{uid}" type="email" required maxlength="254" autocomplete="email" bind:value={email} {placeholder} disabled={status === 'done'} />
  <button class="signup__button" type="submit" disabled={status === 'sending' || status === 'done'}>
    {status === 'done' ? done : status === 'sending' ? '…' : label}
  </button>
  <p class="sr-only" role="status">{status === 'done' ? done : ''}</p>
  {#if status === 'error'}<p class="signup__err" role="alert">{message}</p>{/if}
</form>

<style>
  .signup { display: flex; flex-wrap: wrap; border: 1px solid var(--line-2); border-radius: 999px; padding: 4px; background: rgb(255 255 255 / 0.02); transition: border-color 0.2s; }
  .signup:focus-within { border-color: var(--accent); }
  input { flex: 1; min-width: 0; background: none; border: 0; padding: 0.5rem 0.9rem; font-size: 0.9rem; outline: none; }
  .signup__button { font-family: var(--font-mono); font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; padding: 0.55rem 1rem; border-radius: 999px; background: var(--fg); color: var(--bg); transition: background 0.2s; }
  @media (hover: hover) { .signup__button:hover:not(:disabled) { background: var(--accent); } }
  .signup__button:disabled { opacity: 0.8; cursor: default; }
  .signup__err { flex-basis: 100%; font-size: 0.75rem; color: #ff8d8d; padding: 0.3rem 0.9rem; }
</style>
