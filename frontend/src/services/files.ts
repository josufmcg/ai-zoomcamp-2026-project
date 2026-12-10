/**
 * Bill attachment calls used by the manager and resident screens.
 *
 * Uploads go through the centralized client as multipart form data (the client
 * lets the browser set the boundary), and downloads come back as a `Blob` that
 * the caller turns into an object URL. The backend enforces the 30 MB limit and
 * the content-type allowlist; the UI mirrors the size check only to fail fast.
 */

import { api, apiFetchBlob } from "./apiClient";
import type { StoredFile } from "../types/files";

/** List the attachments of a bill the caller may read. */
export function listBillFiles(billId: number): Promise<StoredFile[]> {
  return api.get<StoredFile[]>(`/bills/${billId}/files`);
}

/** Attach one or more files to a bill the caller manages. */
export function uploadBillFiles(
  billId: number,
  files: readonly File[],
): Promise<StoredFile[]> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file, file.name);
  }
  return api.post<StoredFile[]>(`/bills/${billId}/files`, undefined, {
    formData,
  });
}

/** Remove a file: the row and the stored object are both deleted. */
export function deleteFile(fileId: number): Promise<void> {
  return api.delete<void>(`/files/${fileId}`);
}

/** Download a file's bytes. */
export function downloadFile(fileId: number): Promise<Blob> {
  return apiFetchBlob(`/files/${fileId}`);
}

/**
 * Download a file and save it with its original name.
 *
 * Creates a temporary object URL, clicks a hidden anchor, and revokes the URL,
 * which is the standard way to trigger a download from a fetch response.
 */
export async function saveFile(file: StoredFile): Promise<void> {
  const blob = await downloadFile(file.id);
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.original_filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
