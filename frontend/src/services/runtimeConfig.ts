/**
 * Runtime configuration for the frontend (see docs/multitenancy.md).
 *
 * The SPA is built once and served for every tenant, so the backend URL cannot
 * be baked in at build time alone. At startup the app fetches `/config.json`
 * (served from the web root, mountable per deployment) and uses its
 * `apiBaseUrl` when present. When the file is missing or omits the field, the
 * build-time `VITE_API_URL` is used instead, so local development is unchanged.
 *
 * An empty `apiBaseUrl` means "same origin": the SPA calls the API on its own
 * host, which is the production multi-tenant default (the reverse proxy routes
 * `/api` to the backend).
 */

/** Shape of the runtime configuration file. */
export interface RuntimeConfig {
  /**
   * Base URL of the backend API. An empty string means same-origin (relative
   * URLs). When omitted, the build-time `VITE_API_URL` is used.
   */
  apiBaseUrl?: string;
  /**
   * Optional tenant slug, for display only. The server resolves the tenant
   * from the request host, so this never affects routing.
   */
  tenant?: string;
}

/** Path the runtime configuration is fetched from. */
export const RUNTIME_CONFIG_URL = "/config.json";

let runtimeConfig: RuntimeConfig | null = null;

/** Replace the in-memory runtime configuration (used by the loader and tests). */
export function setRuntimeConfig(config: RuntimeConfig | null): void {
  runtimeConfig = config;
}

/** Return the loaded runtime configuration, or `null` before it is loaded. */
export function getRuntimeConfig(): RuntimeConfig | null {
  return runtimeConfig;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Validate and normalize an unknown value into a {@link RuntimeConfig}. */
export function parseRuntimeConfig(value: unknown): RuntimeConfig {
  if (!isRecord(value)) {
    return {};
  }
  const config: RuntimeConfig = {};
  if (typeof value.apiBaseUrl === "string") {
    config.apiBaseUrl = value.apiBaseUrl;
  }
  if (typeof value.tenant === "string") {
    config.tenant = value.tenant;
  }
  return config;
}

/**
 * Fetch and store the runtime configuration.
 *
 * Never throws: a missing file, a non-2xx response, or a network error all
 * resolve to an empty configuration so the app falls back to the build-time
 * `VITE_API_URL` and still starts.
 */
export async function loadRuntimeConfig(
  url: string = RUNTIME_CONFIG_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<RuntimeConfig> {
  try {
    const response = await fetchImpl(url, { cache: "no-store" });
    if (!response.ok) {
      setRuntimeConfig({});
      return {};
    }
    const config = parseRuntimeConfig(await response.json());
    setRuntimeConfig(config);
    return config;
  } catch {
    setRuntimeConfig({});
    return {};
  }
}
