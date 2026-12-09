"""Select the storage backend from the application settings.

The application factory calls :func:`build_storage` once and stores the result
on ``app.state.storage``, so every request shares one client (and, for S3, one
bucket-readiness check) instead of building a new one per call.
"""

from __future__ import annotations

from app.config import Settings
from app.storage.base import StorageBackend
from app.storage.memory import MemoryStorage
from app.storage.s3 import S3Storage


def build_storage(settings: Settings) -> StorageBackend:
    """Return the backend named by ``STORAGE_BACKEND``.

    ``memory`` is the in-process store the unit suite uses; ``s3`` talks to a
    real S3-compatible service (MinIO locally, S3 in production).
    """
    if settings.storage_backend == "memory":
        return MemoryStorage()
    return S3Storage(settings)
