"""Tests for the object-storage layer (bill attachments).

The unit suite runs against the in-memory backend, so these tests prove the
storage contract (put, open, delete, readiness), the object-key convention, and
the settings that select and configure the backend — all without a network or a
container. The real S3 path is exercised by the integration workflow.
"""

from __future__ import annotations

import io
import threading

import pytest

from app.config import Settings
from app.storage import (
    MemoryStorage,
    S3Storage,
    StorageBackend,
    StorageError,
    build_storage,
    build_storage_key,
)
from app.storage.base import DEFAULT_TENANT_SLUG

# --- Object keys ------------------------------------------------------------


def test_key_uses_the_tenant_prefix_and_bill_folder() -> None:
    key = build_storage_key("acme", 42, "invoice.pdf")

    assert key.startswith("tenants/acme/bills/42/")
    assert key.endswith(".pdf")


def test_key_falls_back_to_the_default_slug_without_a_tenant() -> None:
    key = build_storage_key(None, 7, "receipt.png")

    assert key.startswith(f"tenants/{DEFAULT_TENANT_SLUG}/bills/7/")


def test_two_uploads_of_the_same_name_get_distinct_keys() -> None:
    first = build_storage_key("acme", 1, "invoice.pdf")
    second = build_storage_key("acme", 1, "invoice.pdf")

    assert first != second


def test_key_never_embeds_the_original_filename() -> None:
    """A crafted filename must not become a path segment."""
    key = build_storage_key("acme", 1, "../../etc/passwd")

    assert ".." not in key
    assert "passwd" not in key
    assert key.startswith("tenants/acme/bills/1/")


def test_key_drops_an_unsafe_extension() -> None:
    key = build_storage_key("acme", 1, "payload.p df")

    assert key.startswith("tenants/acme/bills/1/")
    assert " " not in key


def test_key_keeps_a_short_alphanumeric_extension() -> None:
    assert build_storage_key("acme", 1, "photo.JPEG").endswith(".jpeg")


# --- The in-memory backend --------------------------------------------------


def test_memory_backend_round_trips_bytes() -> None:
    storage = MemoryStorage()
    stored = storage.put("k", io.BytesIO(b"hello"), content_type="application/pdf")

    assert stored.size_bytes == 5
    assert stored.content_type == "application/pdf"
    assert storage.open("k").read() == b"hello"


def test_memory_backend_reports_the_stored_content_type() -> None:
    storage = MemoryStorage()
    storage.put("k", io.BytesIO(b"x"), content_type="image/png")

    assert storage.content_type_of("k") == "image/png"
    assert storage.content_type_of("missing") is None


def test_memory_backend_delete_is_idempotent() -> None:
    storage = MemoryStorage()
    storage.put("k", io.BytesIO(b"x"), content_type="image/png")

    storage.delete("k")
    storage.delete("k")

    assert "k" not in storage


def test_memory_backend_open_missing_object_raises() -> None:
    storage = MemoryStorage()

    with pytest.raises(StorageError):
        storage.open("missing")


def test_memory_backend_satisfies_the_protocol() -> None:
    assert isinstance(MemoryStorage(), StorageBackend)


# --- Backend selection ------------------------------------------------------


def test_factory_returns_the_memory_backend_when_configured() -> None:
    storage = build_storage(Settings(_env_file=None, storage_backend="memory"))

    assert isinstance(storage, MemoryStorage)


def test_factory_returns_the_s3_backend_by_default() -> None:
    storage = build_storage(Settings(_env_file=None))

    assert isinstance(storage, S3Storage)


# --- Settings ---------------------------------------------------------------


def test_storage_defaults() -> None:
    settings = Settings(_env_file=None)

    assert settings.storage_backend == "s3"
    assert settings.s3_bucket == "efinges-files"
    assert settings.s3_use_path_style is True
    assert settings.file_max_size_bytes == 30 * 1024 * 1024


def test_allowed_content_types_parse_into_a_set() -> None:
    settings = Settings(_env_file=None)

    assert settings.allowed_content_types == {
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
    }


def test_allowed_content_types_ignore_blank_entries_and_case() -> None:
    settings = Settings(
        _env_file=None,
        file_allowed_content_types=" application/pdf , ,IMAGE/PNG,",
    )

    assert settings.allowed_content_types == {"application/pdf", "image/png"}


def test_storage_settings_read_from_the_environment(monkeypatch) -> None:
    monkeypatch.setenv("STORAGE_BACKEND", "memory")
    monkeypatch.setenv("S3_ENDPOINT_URL", "http://minio:9000")
    monkeypatch.setenv("S3_BUCKET", "custom-bucket")
    monkeypatch.setenv("FILE_MAX_SIZE_BYTES", "1024")

    settings = Settings(_env_file=None)

    assert settings.storage_backend == "memory"
    assert settings.s3_endpoint_url == "http://minio:9000"
    assert settings.s3_bucket == "custom-bucket"
    assert settings.file_max_size_bytes == 1024


# --- The S3 backend (with a stubbed client) ---------------------------------
#
# The integration workflow exercises the S3 backend against a real MinIO. These
# tests cover the same code path without a container by injecting a fake boto3
# client, so the bucket-creation, upload, download, and delete logic is verified
# even when Docker is unavailable.


class _FakeS3Client:
    """A minimal stand-in for the boto3 S3 client."""

    def __init__(self, *, bucket_exists: bool = True) -> None:
        self.objects: dict[str, bytes] = {}
        self.bucket_exists = bucket_exists
        self.created_buckets: list[str] = []
        self.deleted: list[str] = []
        self.put_calls: list[dict] = []

    def head_bucket(self, *, Bucket: str) -> None:  # noqa: N803 - boto3 keyword
        if not self.bucket_exists:
            raise _client_error("404", "Not Found")

    def create_bucket(self, *, Bucket: str) -> None:  # noqa: N803 - boto3 keyword
        self.created_buckets.append(Bucket)
        self.bucket_exists = True

    def put_object(self, *, Bucket: str, Key: str, Body, ContentType: str) -> None:  # noqa: N803
        self.objects[Key] = Body.read()
        self.put_calls.append({"Bucket": Bucket, "Key": Key, "ContentType": ContentType})

    def get_object(self, *, Bucket: str, Key: str):  # noqa: N803
        if Key not in self.objects:
            raise _client_error("NoSuchKey", "Not Found")
        return {"Body": io.BytesIO(self.objects[Key])}

    def delete_object(self, *, Bucket: str, Key: str) -> None:  # noqa: N803
        self.objects.pop(Key, None)
        self.deleted.append(Key)


def _client_error(code: str, message: str):
    from botocore.exceptions import ClientError

    return ClientError({"Error": {"Code": code, "Message": message}}, "op")


def _s3_storage(monkeypatch, client: _FakeS3Client) -> S3Storage:
    """Build an S3Storage whose boto3 client is ``client``."""
    monkeypatch.setattr("app.storage.s3.boto3.client", lambda *a, **k: client)
    return S3Storage(Settings(_env_file=None, s3_bucket="test-bucket"))


def test_s3_put_uploads_and_reports_the_size(monkeypatch) -> None:
    client = _FakeS3Client()
    storage = _s3_storage(monkeypatch, client)

    stored = storage.put("k", io.BytesIO(b"payload"), content_type="application/pdf")

    assert stored.size_bytes == 7
    assert stored.content_type == "application/pdf"
    assert client.objects["k"] == b"payload"
    assert client.put_calls[0]["ContentType"] == "application/pdf"


def test_s3_creates_the_bucket_when_it_is_missing(monkeypatch) -> None:
    client = _FakeS3Client(bucket_exists=False)
    storage = _s3_storage(monkeypatch, client)

    storage.ensure_ready()

    assert client.created_buckets == ["test-bucket"]


def test_s3_creates_the_bucket_only_once(monkeypatch) -> None:
    client = _FakeS3Client(bucket_exists=False)
    storage = _s3_storage(monkeypatch, client)

    storage.ensure_ready()
    storage.ensure_ready()

    assert client.created_buckets == ["test-bucket"]


def test_s3_treats_an_already_created_bucket_as_ready(monkeypatch) -> None:
    """A concurrent creator must not turn a healthy store into a 503."""

    client = _FakeS3Client(bucket_exists=False)

    def already_owned(**kwargs):
        raise _client_error("BucketAlreadyOwnedByYou", "already owned")

    monkeypatch.setattr(client, "create_bucket", already_owned)
    storage = _s3_storage(monkeypatch, client)

    storage.ensure_ready()

    assert storage._ready is True


def test_s3_ensure_ready_is_safe_under_concurrent_first_use(monkeypatch) -> None:
    """Concurrent first requests must create the bucket exactly once."""

    client = _FakeS3Client(bucket_exists=False)
    storage = _s3_storage(monkeypatch, client)
    barrier = threading.Barrier(8)
    errors: list[BaseException] = []

    def worker() -> None:
        try:
            barrier.wait()
            storage.ensure_ready()
        except BaseException as exc:  # noqa: BLE001 - recorded for the assert
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert errors == []
    assert client.created_buckets == ["test-bucket"]


def test_s3_open_returns_the_stored_bytes(monkeypatch) -> None:
    client = _FakeS3Client()
    storage = _s3_storage(monkeypatch, client)
    storage.put("k", io.BytesIO(b"payload"), content_type="application/pdf")

    assert storage.open("k").read() == b"payload"


def test_s3_open_missing_object_raises_storage_error(monkeypatch) -> None:
    client = _FakeS3Client()
    storage = _s3_storage(monkeypatch, client)

    with pytest.raises(StorageError):
        storage.open("missing")


def test_s3_delete_removes_the_object(monkeypatch) -> None:
    client = _FakeS3Client()
    storage = _s3_storage(monkeypatch, client)
    storage.put("k", io.BytesIO(b"payload"), content_type="application/pdf")

    storage.delete("k")

    assert "k" not in client.objects
    assert client.deleted == ["k"]


def test_s3_put_failure_is_wrapped_in_storage_error(monkeypatch) -> None:
    client = _FakeS3Client()

    def boom(**kwargs):
        raise _client_error("InternalError", "boom")

    monkeypatch.setattr(client, "put_object", boom)
    storage = _s3_storage(monkeypatch, client)

    with pytest.raises(StorageError):
        storage.put("k", io.BytesIO(b"payload"), content_type="application/pdf")


def test_s3_backend_satisfies_the_protocol(monkeypatch) -> None:
    assert isinstance(_s3_storage(monkeypatch, _FakeS3Client()), StorageBackend)
