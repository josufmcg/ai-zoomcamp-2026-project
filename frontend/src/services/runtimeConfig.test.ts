import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getRuntimeConfig,
  loadRuntimeConfig,
  parseRuntimeConfig,
  RUNTIME_CONFIG_URL,
  setRuntimeConfig,
} from "./runtimeConfig";
import { BUILD_TIME_API_URL, resolveApiBaseUrl } from "./apiClient";

/** Build a `Response`-like object for the mocked `fetch`. */
function jsonResponse(
  body: unknown,
  init: { status?: number; ok?: boolean } = {},
): Response {
  const status = init.status ?? 200;
  return {
    ok: init.ok ?? (status >= 200 && status < 300),
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("runtimeConfig", () => {
  afterEach(() => {
    setRuntimeConfig(null);
    vi.restoreAllMocks();
  });

  it("parses a valid configuration", () => {
    expect(parseRuntimeConfig({ apiBaseUrl: "https://api.example.com", tenant: "acme" })).toEqual({
      apiBaseUrl: "https://api.example.com",
      tenant: "acme",
    });
  });

  it("ignores non-string fields and non-objects", () => {
    expect(parseRuntimeConfig({ apiBaseUrl: 42, tenant: null })).toEqual({});
    expect(parseRuntimeConfig(null)).toEqual({});
    expect(parseRuntimeConfig("nope")).toEqual({});
  });

  it("keeps an empty apiBaseUrl (same-origin)", () => {
    expect(parseRuntimeConfig({ apiBaseUrl: "" })).toEqual({ apiBaseUrl: "" });
  });

  it("loads and stores the configuration from the server", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ apiBaseUrl: "https://api.example.com" }));

    const config = await loadRuntimeConfig();

    expect(config).toEqual({ apiBaseUrl: "https://api.example.com" });
    expect(getRuntimeConfig()).toEqual({ apiBaseUrl: "https://api.example.com" });
    expect(fetchMock).toHaveBeenCalledWith(RUNTIME_CONFIG_URL, { cache: "no-store" });
  });

  it("falls back to an empty configuration on a non-2xx response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(null, { status: 404 }));

    const config = await loadRuntimeConfig();

    expect(config).toEqual({});
    expect(getRuntimeConfig()).toEqual({});
  });

  it("falls back to an empty configuration on a network error", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const config = await loadRuntimeConfig();

    expect(config).toEqual({});
  });
});

describe("resolveApiBaseUrl", () => {
  afterEach(() => {
    setRuntimeConfig(null);
  });

  it("uses the build-time URL when no runtime config is loaded", () => {
    expect(resolveApiBaseUrl()).toBe(BUILD_TIME_API_URL);
  });

  it("prefers the runtime apiBaseUrl", () => {
    setRuntimeConfig({ apiBaseUrl: "https://api.example.com" });

    expect(resolveApiBaseUrl()).toBe("https://api.example.com");
  });

  it("strips trailing slashes from the runtime URL", () => {
    setRuntimeConfig({ apiBaseUrl: "https://api.example.com/" });

    expect(resolveApiBaseUrl()).toBe("https://api.example.com");
  });

  it("supports same-origin (empty string)", () => {
    setRuntimeConfig({ apiBaseUrl: "" });

    expect(resolveApiBaseUrl()).toBe("");
  });

  it("falls back to the build-time URL when apiBaseUrl is absent", () => {
    setRuntimeConfig({ tenant: "acme" });

    expect(resolveApiBaseUrl()).toBe(BUILD_TIME_API_URL);
  });
});
