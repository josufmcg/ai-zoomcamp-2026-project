/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Build-time fallback for the backend API base URL. The deployment's runtime
   * `/config.json` (`apiBaseUrl`) takes precedence; see `services/runtimeConfig.ts`.
   */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
