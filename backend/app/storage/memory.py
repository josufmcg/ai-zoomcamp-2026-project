"""In-process object store used by the unit suite.

The unit tests run against in-memory SQLite and must not need a network, a
container, or credentials, so they use this backend instead of MinIO. It keeps
each object's bytes in a dictionary, which is enough to prove the upload,
download, and delete paths end to end without leaving the process.

It is also selectable at runtime with ``STORAGE_BACKEND=memory``, which is handy
for a quick local run of the API without the compose stack.
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from typing import BinaryIO

from app.storage.base import StorageError, StoredObject


@dataclass
class _Object:
    """One stored object: its bytes and the content type it was written with."""

    data: bytes
    content_type: str


class MemoryStorage:
    """A dictionary-backed :class:`~app.storage.base.StorageBackend`."""

    def __init__(self) -> None:
        self._objects: dict[str, _Object] = {}

    def put(self, key: str, fileobj: BinaryIO, *, content_type: str) -> StoredObject:
        """Read ``fileobj`` to the end and store it under ``key``."""
        data = fileobj.read()
        self._objects[key] = _Object(data=data, content_type=content_type)
        return StoredObject(key=key, size_bytes=len(data), content_type=content_type)

    def open(self, key: str) -> BinaryIO:
        """Return a fresh stream over the stored bytes."""
        stored = self._objects.get(key)
        if stored is None:
            raise StorageError(f"Object not found: {key}")
        return io.BytesIO(stored.data)

    def delete(self, key: str) -> None:
        """Remove ``key``; a missing key is not an error."""
        self._objects.pop(key, None)

    def ensure_ready(self) -> None:
        """Nothing to check: the store is always available in-process."""

    def content_type_of(self, key: str) -> str | None:
        """Return the content type ``key`` was stored with, for assertions."""
        stored = self._objects.get(key)
        return stored.content_type if stored is not None else None

    def __contains__(self, key: object) -> bool:
        """Support ``key in storage`` in tests."""
        return key in self._objects
