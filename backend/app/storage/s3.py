"""S3-compatible object storage backed by boto3.

The same implementation serves MinIO locally and AWS S3 in production; only the
endpoint, credentials, and path-style flag differ. Path-style addressing is the
default because MinIO (and most S3-compatible services) require it, while AWS
accepts it too.

The bucket is created lazily and idempotently on first use, so a hand-started
MinIO works without the compose init container and a fresh deployment needs no
manual setup step. Every boto3 failure is wrapped in :class:`StorageError` so
callers see one exception type regardless of which backend is configured.
"""

from __future__ import annotations

import threading
from typing import BinaryIO

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.config import Settings
from app.storage.base import StorageError, StoredObject


class S3Storage:
    """A :class:`~app.storage.base.StorageBackend` over an S3-compatible API."""

    def __init__(self, settings: Settings) -> None:
        self._bucket = settings.s3_bucket
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key_id,
            aws_secret_access_key=settings.s3_secret_access_key,
            config=Config(
                s3={"addressing_style": "path" if settings.s3_use_path_style else "auto"}
            ),
        )
        self._ready = False
        # ``ensure_ready`` runs on every request, so the first concurrent
        # uploads must not both try to create the bucket.
        self._ready_lock = threading.Lock()

    def put(self, key: str, fileobj: BinaryIO, *, content_type: str) -> StoredObject:
        """Upload ``fileobj`` under ``key`` and return what was stored.

        The size is measured before the upload by seeking to the end and back,
        so the reported size is the real one rather than whatever position the
        stream happens to be left at afterwards.
        """
        self.ensure_ready()
        size = _measure(fileobj)
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=fileobj,
                ContentType=content_type,
            )
        except (BotoCoreError, ClientError) as exc:
            raise StorageError(f"Could not store object {key}") from exc
        return StoredObject(key=key, size_bytes=size, content_type=content_type)

    def open(self, key: str) -> BinaryIO:
        """Return the object body as a readable stream."""
        self.ensure_ready()
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
        except ClientError as exc:
            raise StorageError(f"Object not found: {key}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Could not read object {key}") from exc
        return response["Body"]

    def delete(self, key: str) -> None:
        """Remove ``key``; S3 treats a missing key as a successful delete."""
        self.ensure_ready()
        try:
            self._client.delete_object(Bucket=self._bucket, Key=key)
        except (BotoCoreError, ClientError) as exc:
            raise StorageError(f"Could not delete object {key}") from exc

    def ensure_ready(self) -> None:
        """Create the bucket if it is missing, once per process.

        The check is guarded by a lock and re-checked inside it, so concurrent
        first requests create the bucket once instead of racing and turning a
        healthy store into a 503.
        """
        if self._ready:
            return
        with self._ready_lock:
            if self._ready:
                return
            try:
                self._client.head_bucket(Bucket=self._bucket)
            except ClientError as exc:
                if not _is_missing_bucket(exc):
                    raise StorageError(f"Object store is not reachable: {exc}") from exc
                try:
                    self._client.create_bucket(Bucket=self._bucket)
                except ClientError as create_exc:
                    # Another process may have created it between the head and
                    # the create; that is success, not a failure.
                    if not _is_existing_bucket(create_exc):
                        raise StorageError(
                            f"Could not create bucket {self._bucket}"
                        ) from create_exc
                except BotoCoreError as create_exc:
                    raise StorageError(f"Could not create bucket {self._bucket}") from create_exc
            except BotoCoreError as exc:
                raise StorageError(f"Object store is not reachable: {exc}") from exc
            self._ready = True


def _is_missing_bucket(exc: ClientError) -> bool:
    """Return True when a ``head_bucket`` failure means "no such bucket"."""
    code = exc.response.get("Error", {}).get("Code")
    return code in {"404", "NoSuchBucket", "NotFound"}


def _is_existing_bucket(exc: ClientError) -> bool:
    """Return True when a ``create_bucket`` failure means "already there"."""
    code = exc.response.get("Error", {}).get("Code")
    return code in {"BucketAlreadyOwnedByYou", "BucketAlreadyExists"}


def _measure(fileobj: BinaryIO) -> int:
    """Return the number of bytes in ``fileobj``, restoring its position.

    A seekable stream (the spooled upload the router hands over) reports its
    real size. A stream that cannot seek reports ``0`` rather than failing the
    upload, since the size is metadata and the router has already enforced the
    limit while reading.
    """
    try:
        position = fileobj.tell()
        fileobj.seek(0, 2)
        size = fileobj.tell()
        fileobj.seek(position)
    except (OSError, ValueError):  # pragma: no cover - defensive
        return 0
    return size
