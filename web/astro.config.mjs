// @ts-check
import { defineConfig } from 'astro/config';
import svelte from '@astrojs/svelte';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { fileURLToPath } from 'node:url';
import matrixTheme from './src/lib/shiki-matrix.json' with { type: 'json' };

const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:8080';

export default defineConfig({
  site: 'https://natancavalcanti.dev',
  trailingSlash: 'never',
  output: 'static',
  integrations: [
    svelte(),
    mdx(),
    sitemap({
      i18n: { defaultLocale: 'en', locales: { en: 'en', pt: 'pt-BR' } },
      filter: (page) => !page.endsWith('.md') && !page.includes('/404'),
    }),
  ],
  markdown: {
    shikiConfig: { theme: /** @type {import('shiki').ThemeRegistration} */ (/** @type {unknown} */ (matrixTheme)) },
  },
  prefetch: { prefetchAll: false, defaultStrategy: 'hover' },
  // Every stylesheet is a file, never an inline <style>. The CSP <meta> of the first page loaded stays in force across
  // ClientRouter navigations, and it only carries the hashes of that page's inline styles: the next page's would be
  // refused and the page would lose its layout. Files are covered by 'self' on every page (e2e/interactions.spec.ts).
  build: { inlineStylesheets: 'never' },
  // Content-Security-Policy as a <meta> tag on every page, with the SHA-256 of each script and style Astro emits.
  // frame-ancestors can't live in a <meta> policy: infra/edge/viewer-response.js sends it as a header.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "media-src 'self' blob:",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      // Pages may add sources for themselves with Astro.csp (only /docs/api does: see that page).
      scriptDirective: {
        resources: ["'self'"],
        // Astro hashes the scripts it bundles, not is:inline ones: the one-liner in layouts/Base.astro that adds the
        // "js" class. Change that script and this hash together (the CSP e2e test fails otherwise).
        hashes: ['sha256-/x7W7R75k8Roq0WaVRQX9blP4OufE5xbAdzklGxsgpw='],
      },
      styleDirective: { resources: ["'self'", { resource: "'unsafe-inline'", kind: 'attribute' }] },
    },
  },
  vite: {
    resolve: {
      alias: {
        '@content': fileURLToPath(new URL('../content', import.meta.url)),
      },
    },
    server: {
      proxy: {
        '/api': { target: API_ORIGIN, changeOrigin: true },
      },
    },
  },
});
