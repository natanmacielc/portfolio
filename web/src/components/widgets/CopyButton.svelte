<script lang="ts">
  let { text, label = 'copy', done = 'copied' }: { text: string; label?: string; done?: string } = $props();
  let copied = $state(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    copied = true;
    setTimeout(() => (copied = false), 1600);
  }
</script>
<button class="copy" class:copied onclick={copy} aria-live="polite">{copied ? done : label}</button>
<style>
  .copy { font-family: var(--font-mono); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; padding: 0.3rem 0.7rem; border: 1px solid var(--line-2); border-radius: 999px; color: var(--fg-2); transition: all 0.2s; flex-shrink: 0; }
  @media (hover: hover) { .copy:hover { color: var(--fg); border-color: var(--fg-2); } }
  .copy.copied { color: var(--accent-ink); background: var(--ok); border-color: var(--ok); }
</style>
