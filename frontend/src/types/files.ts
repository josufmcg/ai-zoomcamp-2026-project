/**
 * Stored-file types shared by the frontend (bill attachments).
 *
 * `StoredFile` mirrors the backend `FileRead` schema. The object-store key is
 * deliberately absent: downloads go through `GET /files/{id}`, which re-checks
 * access, so the client never needs (or receives) a direct storage path.
 */

/** One file attached to a bill (backend `FileRead`). */
export interface StoredFile {
  id: number;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  checksum_sha256: string;
  uploaded_by_id: number;
  /** ISO timestamp. */
  created_at: string;
}

/** The largest single file the backend accepts, in bytes (30 MiB). */
export const MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024;

/** Content types the backend accepts for upload. */
export const ALLOWED_CONTENT_TYPES: readonly string[] = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/** Format a byte count for display, e.g. `1.4 MB`. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Return the first file that is too large, or `null` when every file fits.
 *
 * This mirrors the backend's limit so the UI can reject an oversized selection
 * before uploading; the server remains the authority and re-checks the size
 * while reading the body.
 */
export function findOversizedFile(files: readonly File[]): File | null {
  return files.find((file) => file.size > MAX_FILE_SIZE_BYTES) ?? null;
}
