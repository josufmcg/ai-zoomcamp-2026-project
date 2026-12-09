"""The storage interface and the object-key convention.

:class:`StorageBackend` is the whole contract the application depends on: put
bytes, open them again, delete them, and prove the store is reachable. Keeping
it this small means the S3 implementation, the in-memory test double, and any
future backend are interchangeable, and the routers never learn which one is
configured.

Object keys are built by :func:`build_storage_key` so the layout is decided in
one place. The tenant slug is the first path segment, which keeps every tenant's
objects in a distinct prefix inside the shared bucket and makes a per-tenant
lifecycle rule or export a prefix operation rather than a bucket operation.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import BinaryIO, Protocol, runtime_checkable

# Slug used for the key prefix in single-tenant mode, where no tenant resolves.
DEFAULT_TENANT_SLUG = "default"


class StorageError(RuntimeError):
    """Raised when the object store cannot satisfy a request.

    The routers translate this into a 503 so a storage outage is reported as an
    unavailable dependency rather than an unhandled 500.
    """


@dataclass(frozen=True)
class StoredObject:
    """What a backend reports after a successful ``put``."""

    key: str
    size_bytes: int
    content_type: str


@runtime_checkable
class StorageBackend(Protocol):
    """The object-store operations the application needs."""

    def put(self, key: str, fileobj: BinaryIO, *, content_type: str) -> StoredObject:
        """Store ``fileobj`` under ``key`` and return what was stored."""
        ...

    def open(self, key: str) -> BinaryIO:
        """Return a readable stream for ``key``.

        Raises :class:`StorageError` when the object does not exist.
        """
        ...

    def delete(self, key: str) -> None:
        """Remove ``key``. Deleting a missing object is not an error."""
        ...

    def ensure_ready(self) -> None:
        """Verify the store is reachable, creating the bucket if needed."""
        ...


def build_storage_key(
    tenant_slug: str | None,
    bill_id: int,
    filename: str,
) -> str:
    """Return the object key for one uploaded file.

    The layout is ``tenants/<slug>/bills/<bill_id>/<uuid><ext>``. The random
    UUID is what makes the key unique: two uploads of the same filename never
    collide, and the original name is kept only as metadata (never as a path
    segment, so a crafted filename cannot escape the prefix). The extension is
    preserved from the original name for human-readable listings, sanitized to
    a short alphanumeric suffix.
    """
    slug = tenant_slug or DEFAULT_TENANT_SLUG
    suffix = _safe_suffix(filename)
    return str(PurePosixPath("tenants", slug, "bills", str(bill_id), f"{uuid.uuid4().hex}{suffix}"))


def _safe_suffix(filename: str) -> str:
    """Return a sanitized ``.ext`` suffix for ``filename``, or an empty string.

    Only a short, alphanumeric extension is kept; anything else (a path, a
    traversal attempt, an over-long or non-ASCII suffix) is dropped rather than
    sanitized into something surprising.
    """
    name = PurePosixPath(filename.replace("\\", "/")).name
    if "." not in name:
        return ""
    extension = name.rsplit(".", 1)[1].lower()
    if not extension or len(extension) > 10 or not extension.isalnum():
        return ""
    return f".{extension}"
