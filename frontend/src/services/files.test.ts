/**
 * Bill attachment service tests.
 *
 * Covers the multipart upload shape (every selected file is appended under the
 * `files` field), the delete call, and the download helper, plus the pure size
 * helpers the UI uses to fail fast on an oversized selection.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteFile,
  downloadFile,
  listBillFiles,
  saveFile,
  uploadBillFiles,
} from "./files";
import {
  ALLOWED_CONTENT_TYPES,
  MAX_FILE_SIZE_BYTES,
  findOversizedFile,
  formatFileSize,
} from "../types/files";

/** Build a `Response`-like object for the mocked `fetch`. */
function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === null ? "" : JSON.stringify(body)),
  } as unknown as Response;
}

describe("file services", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uploads every selected file under the `files` field", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse([], 201));
    const files = [
      new File(["a"], "invoice.pdf", { type: "application/pdf" }),
      new File(["b"], "receipt.png", { type: "image/png" }),
    ];

    await uploadBillFiles(7, files);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/bills/7/files");
    expect(init?.method).toBe("POST");
    const body = init?.body as FormData;
    expect(body.getAll("files")).toHaveLength(2);
    expect((body.getAll("files")[0] as File).name).toBe("invoice.pdf");
    // The client must not set Content-Type: the browser writes the boundary.
    const headers = init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined();
  });

  it("lists a bill's attachments", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse([{ id: 1 }]));

    const result = await listBillFiles(7);

    expect(result).toEqual([{ id: 1 }]);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/bills/7/files");
  });

  it("deletes a file by id", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(null, 204));

    await deleteFile(3);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/files/3");
    expect(init?.method).toBe("DELETE");
  });

  it("downloads a file as a Blob", async () => {
    const blob = new Blob(["bytes"], { type: "application/pdf" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => blob,
    } as unknown as Response);

    await expect(downloadFile(3)).resolves.toBe(blob);
  });

  it("saves a file with its original name", async () => {
    const blob = new Blob(["bytes"], { type: "application/pdf" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => blob,
    } as unknown as Response);
    const createObjectURL = vi.fn(() => "blob:mock");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    await saveFile({
      id: 3,
      original_filename: "invoice.pdf",
      content_type: "application/pdf",
      size_bytes: 5,
      checksum_sha256: "a".repeat(64),
      uploaded_by_id: 1,
      created_at: "2026-01-01T00:00:00Z",
    });

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
    vi.unstubAllGlobals();
  });
});

describe("file helpers", () => {
  it("formats byte counts", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("finds the first oversized file", () => {
    const small = new File(["x"], "small.pdf");
    const big = new File([new Uint8Array(MAX_FILE_SIZE_BYTES + 1)], "big.pdf");

    expect(findOversizedFile([small])).toBeNull();
    expect(findOversizedFile([small, big])).toBe(big);
  });

  it("accepts a file exactly at the limit", () => {
    const exact = new File([new Uint8Array(MAX_FILE_SIZE_BYTES)], "exact.pdf");

    expect(findOversizedFile([exact])).toBeNull();
  });

  it("exposes the allowlist the backend enforces", () => {
    expect(ALLOWED_CONTENT_TYPES).toContain("application/pdf");
    expect(ALLOWED_CONTENT_TYPES).toContain("image/png");
  });
});
