/**
 * Bill attachments (bill file uploads).
 *
 * One component renders a bill's attachments for both roles: residents get
 * download links, managers additionally get a multi-file picker and a remove
 * button per attachment. The backend is the authority on the 30 MB limit and
 * the content-type allowlist; the picker mirrors the size check only so an
 * oversized selection fails immediately with a readable message instead of
 * after a long upload.
 *
 * Downloads go through `GET /files/{id}`, which re-checks access on every
 * request, so the component never needs a storage URL.
 */

import { useRef, useState, type ChangeEvent } from "react";

import { useI18n } from "../i18n/I18nContext";
import { fileApi } from "../services";
import {
  ALLOWED_CONTENT_TYPES,
  MAX_FILE_SIZE_BYTES,
  findOversizedFile,
  formatFileSize,
  type StoredFile,
} from "../types/files";
import { formatDateTime } from "./format";
import { Notice } from "./components";

/** Human-readable label for an accepted content type. */
function typeLabel(contentType: string): string {
  switch (contentType) {
    case "application/pdf":
      return "PDF";
    case "image/jpeg":
      return "JPEG";
    case "image/png":
      return "PNG";
    case "image/webp":
      return "WebP";
    default:
      return contentType;
  }
}

/** The `accept` attribute for the file picker, derived from the allowlist. */
const ACCEPT_ATTRIBUTE = ALLOWED_CONTENT_TYPES.join(",");

export function BillAttachments({
  billId,
  files,
  canManage,
  onChanged,
}: {
  billId: number;
  files: readonly StoredFile[];
  /** Managers may upload and remove; residents only download. */
  canManage: boolean;
  /** Called after a successful upload or removal so the caller can reload. */
  onChanged: () => void;
}) {
  const { language, t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const limit = formatFileSize(MAX_FILE_SIZE_BYTES);

  async function handleSelection(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    // Reset the input so picking the same file again still fires a change.
    event.target.value = "";
    if (selected.length === 0) {
      return;
    }
    const oversized = findOversizedFile(selected);
    if (oversized) {
      setError(
        t("{{name}} is larger than the {{limit}} limit.", {
          name: oversized.name,
          limit,
        }),
      );
      return;
    }
    setUploading(true);
    setError(null);
    try {
      await fileApi.uploadBillFiles(billId, selected);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to upload the file."));
    } finally {
      setUploading(false);
    }
  }

  async function remove(file: StoredFile) {
    setRemovingId(file.id);
    setError(null);
    try {
      await fileApi.deleteFile(file.id);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to remove the file."));
    } finally {
      setRemovingId(null);
    }
  }

  async function download(file: StoredFile) {
    setError(null);
    try {
      await fileApi.saveFile(file);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("Unable to download the file."),
      );
    }
  }

  return (
    <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {t("Attachments")}
      </p>

      {files.length === 0 ? (
        <p
          className="mt-1 text-sm text-slate-500 dark:text-slate-400"
          data-testid={`attachments-empty-${billId}`}
        >
          {t("No attachments.")}
        </p>
      ) : (
        <ul
          className="mt-1 flex flex-col gap-1"
          data-testid={`attachments-${billId}`}
        >
          {files.map((file) => (
            <li
              key={file.id}
              className="flex flex-wrap items-center gap-2 text-sm"
              data-testid={`attachment-${file.id}`}
            >
              <button
                type="button"
                onClick={() => download(file)}
                className="font-medium text-slate-900 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900 dark:text-slate-100 dark:decoration-slate-600 dark:hover:decoration-slate-100"
                data-testid={`attachment-download-${file.id}`}
              >
                {file.original_filename}
              </button>
              <span className="text-slate-500 dark:text-slate-400">
                {formatFileSize(file.size_bytes)}
                {" · "}
                {formatDateTime(file.created_at, language)}
              </span>
              {canManage && (
                <button
                  type="button"
                  onClick={() => remove(file)}
                  disabled={removingId === file.id}
                  className="rounded-md border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
                  data-testid={`attachment-remove-${file.id}`}
                >
                  {removingId === file.id ? t("Removing…") : t("Remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT_ATTRIBUTE}
            aria-label={t("Attach files")}
            onChange={handleSelection}
            disabled={uploading}
            className="block w-full max-w-xs text-sm text-slate-600 file:mr-2 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white hover:file:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-300 dark:file:bg-slate-100 dark:file:text-slate-900 dark:hover:file:bg-slate-300"
            data-testid={`attachment-input-${billId}`}
          />
          {uploading && (
            <span className="text-sm text-slate-500 dark:text-slate-400">
              {t("Uploading…")}
            </span>
          )}
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {t("{{types}} up to {{limit}} each.", {
              types: ALLOWED_CONTENT_TYPES.map(typeLabel).join(", "),
              limit,
            })}
          </span>
        </div>
      )}

      {error && (
        <div className="mt-2">
          <Notice tone="red">{error}</Notice>
        </div>
      )}
    </div>
  );
}

export default BillAttachments;
