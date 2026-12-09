"""Stored-file schemas (bill attachments).

``FileRead`` is the public representation of one attachment: everything a client
needs to list it and link to its download, and nothing about where the object
physically lives. The ``storage_key`` is deliberately **not** exposed — the
download goes through ``GET /files/{id}``, which re-checks access, so a client
never needs (or gets) a direct object-store path.
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from app.models import StoredFile


class FileRead(BaseModel):
    """Public representation of one stored file."""

    id: int
    original_filename: str
    content_type: str
    size_bytes: int
    checksum_sha256: str
    uploaded_by_id: int
    created_at: datetime

    @classmethod
    def from_file(cls, stored_file: StoredFile) -> FileRead:
        """Build the response from a stored-file row."""
        return cls(
            id=stored_file.id,
            original_filename=stored_file.original_filename,
            content_type=stored_file.content_type,
            size_bytes=stored_file.size_bytes,
            checksum_sha256=stored_file.checksum_sha256,
            uploaded_by_id=stored_file.uploaded_by_id,
            created_at=stored_file.created_at,
        )
