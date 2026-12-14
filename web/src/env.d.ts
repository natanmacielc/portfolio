/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** "true" builds Ask Natan into the site. Off in phase 1; set it in web/.env for local development. */
  readonly PUBLIC_ASK_ENABLED?: string;
  /** "true" adds live building to /holodeck and live stats to /holodeck/control. Off by default; recorded runs play. */
  readonly PUBLIC_HOLODECK_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
