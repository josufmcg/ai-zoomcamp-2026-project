"""Object storage for uploaded files (bill attachments).

Uploaded files are kept in an S3-compatible object store rather than in the
database: the database holds the metadata (see ``app/models/files.py``) and the
object store holds the bytes. This package isolates that dependency behind a
small interface so the domain code never imports boto3 directly and the unit
suite can run without a network:

* :mod:`app.storage.base` - the :class:`StorageBackend` protocol, the
  :class:`StoredObject` result, and :func:`build_storage_key`.
* :mod:`app.storage.s3` - the boto3-backed implementation used in production
  and against MinIO locally.
* :mod:`app.storage.memory` - an in-process dictionary backend for tests.
* :mod:`app.storage.factory` - :func:`build_storage`, which picks the backend
  from the ``STORAGE_BACKEND`` setting.
"""

from __future__ import annotations

from app.storage.base import (
    StorageBackend,
    StorageError,
    StoredObject,
    build_storage_key,
)
from app.storage.factory import build_storage
from app.storage.memory import MemoryStorage
from app.storage.s3 import S3Storage

__all__ = [
    "MemoryStorage",
    "S3Storage",
    "StorageBackend",
    "StorageError",
    "StoredObject",
    "build_storage",
    "build_storage_key",
]
