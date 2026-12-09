"""Integration workflow 4: bill attachments through real object storage.

From the architecture document: *manager attaches the invoice to a bill →
resident downloads it*. This workflow drives the whole attachment path through
the HTTP API against a real database **and a real S3-compatible object store**
(MinIO locally, the same service in CI), so the boto3 client, the bucket
creation, the multipart upload, the streamed download, and the hard delete are
all exercised for real rather than against the in-memory double the unit suite
uses.

The workflow skips with a clear message when ``S3_ENDPOINT_URL`` is unset, so
the default ``make integration`` (PostgreSQL only) keeps working without MinIO.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.models import Bill, StoredFile, UserRole
from app.storage import StorageBackend
from tests.integration.helpers import (
    assert_denied,
    assert_hidden,
    create_account,
    provision_workflow,
)

TODAY = date.today()

# Minimal but *valid* payloads: the router checks the leading bytes against the
# declared content type, so a fake PDF must really start with "%PDF".
PDF_BYTES = b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + b"\x00" * 32


def _issue_bill(client, headers, unit_id: int) -> dict:
    """Issue a bill for one unit and return the response body."""
    response = client.post(
        "/bills",
        json={
            "unit_id": unit_id,
            "amount": "250.00",
            "description": "Quarterly fee with invoice",
            "issue_date": TODAY.isoformat(),
            "due_date": (TODAY + timedelta(days=20)).isoformat(),
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _upload(client, headers, bill_id: int, files: list[tuple[str, bytes, str]]):
    """Upload ``files`` as multipart form data and return the raw response."""
    return client.post(
        f"/bills/{bill_id}/files",
        files=[("files", (name, data, content_type)) for name, data, content_type in files],
        headers=headers,
    )


def test_manager_uploads_and_resident_downloads_attachments(
    client, db_session, bootstrap_admin, clean_storage: StorageBackend
):
    """The full attachment workflow: upload two files, download, then delete."""
    flow = provision_workflow(client, bootstrap_admin)
    bill = _issue_bill(client, flow.manager_headers, flow.apartment["id"])
    bill_id = bill["id"]

    # A freshly issued bill carries no attachments.
    assert bill["files"] == []

    # The manager attaches an invoice and a receipt in one request.
    uploaded = _upload(
        client,
        flow.manager_headers,
        bill_id,
        [
            ("invoice.pdf", PDF_BYTES, "application/pdf"),
            ("receipt.png", PNG_BYTES, "image/png"),
        ],
    )
    assert uploaded.status_code == 201, uploaded.text
    attachments = uploaded.json()
    assert [row["original_filename"] for row in attachments] == ["invoice.pdf", "receipt.png"]
    assert [row["content_type"] for row in attachments] == ["application/pdf", "image/png"]
    assert [row["size_bytes"] for row in attachments] == [len(PDF_BYTES), len(PNG_BYTES)]

    # The metadata is persisted, and the object key is *not* part of the API.
    stored = db_session.execute(
        select(StoredFile).where(StoredFile.id == attachments[0]["id"])
    ).scalar_one()
    assert stored.storage_key.startswith("tenants/")
    assert stored.storage_key.endswith(".pdf")
    assert "storage_key" not in attachments[0]
    # The bytes really reached the object store.
    assert stored.storage_key in _keys(clean_storage)

    # The bill list and detail now carry the attachments, so the UI needs no
    # extra round trip.
    listed = client.get("/bills", headers=flow.resident_headers).json()
    assert [row["id"] for row in listed] == [bill_id]
    assert len(listed[0]["files"]) == 2
    detail = client.get(f"/bills/{bill_id}", headers=flow.resident_headers).json()
    assert len(detail["files"]) == 2

    # The resident lists and downloads them; the bytes round-trip exactly.
    resident_list = client.get(f"/bills/{bill_id}/files", headers=flow.resident_headers)
    assert resident_list.status_code == 200, resident_list.text
    assert len(resident_list.json()) == 2

    invoice_id = attachments[0]["id"]
    download = client.get(f"/files/{invoice_id}", headers=flow.resident_headers)
    assert download.status_code == 200, download.text
    assert download.content == PDF_BYTES
    assert download.headers["content-type"] == "application/pdf"
    assert "attachment" in download.headers["content-disposition"]
    assert "invoice.pdf" in download.headers["content-disposition"]

    # The manager removes one attachment: the row and the object both go.
    removed_key = stored.storage_key
    deleted = client.delete(f"/files/{invoice_id}", headers=flow.manager_headers)
    assert deleted.status_code == 204, deleted.text
    assert client.get(f"/files/{invoice_id}", headers=flow.resident_headers).status_code == 404
    assert (
        db_session.execute(
            select(StoredFile).where(StoredFile.id == invoice_id)
        ).scalar_one_or_none()
        is None
    )
    assert removed_key not in _keys(clean_storage)

    # The remaining attachment is still readable.
    assert len(client.get(f"/bills/{bill_id}/files", headers=flow.resident_headers).json()) == 1


def test_attachment_scope_and_role_boundaries(
    client, bootstrap_admin, clean_storage: StorageBackend
):
    """Attachments follow the bill's scope, and only managers may write."""
    flow = provision_workflow(client, bootstrap_admin)
    bill = _issue_bill(client, flow.manager_headers, flow.apartment["id"])
    bill_id = bill["id"]
    uploaded = _upload(
        client, flow.manager_headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    )
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()[0]["id"]

    # A resident may not upload or delete.
    assert_denied(
        _upload(client, flow.resident_headers, bill_id, [("x.pdf", PDF_BYTES, "application/pdf")])
    )
    assert_denied(client.delete(f"/files/{file_id}", headers=flow.resident_headers))

    # A manager without scope over the community cannot upload, and the file is
    # hidden from them rather than forbidden.
    outsider = create_account(
        client,
        flow.admin_headers,
        email="outsider-files@integration.test",
        role=UserRole.MANAGER,
    )
    outsider_headers = outsider.sign_in(client)
    assert_denied(
        _upload(client, outsider_headers, bill_id, [("x.pdf", PDF_BYTES, "application/pdf")])
    )
    assert_hidden(client.get(f"/files/{file_id}", headers=outsider_headers))
    assert_hidden(client.delete(f"/files/{file_id}", headers=outsider_headers))

    # A resident with no units sees nothing and cannot download.
    other = create_account(
        client,
        flow.admin_headers,
        email="other-files@integration.test",
        role=UserRole.RESIDENT,
    )
    other_headers = other.sign_in(client)
    assert_hidden(client.get(f"/files/{file_id}", headers=other_headers))
    assert client.get(f"/bills/{bill_id}/files", headers=other_headers).status_code == 404

    # An administrator reaches everything.
    assert client.get(f"/files/{file_id}", headers=flow.admin_headers).status_code == 200


def test_upload_is_atomic_and_validated(client, db_session, bootstrap_admin, clean_storage):
    """A rejected request stores nothing, and the type is really checked."""
    flow = provision_workflow(client, bootstrap_admin)
    bill = _issue_bill(client, flow.manager_headers, flow.apartment["id"])
    bill_id = bill["id"]

    # One good file plus one unsupported type: nothing at all is stored.
    rejected = _upload(
        client,
        flow.manager_headers,
        bill_id,
        [
            ("invoice.pdf", PDF_BYTES, "application/pdf"),
            ("notes.txt", b"just text", "text/plain"),
        ],
    )
    assert rejected.status_code == 415, rejected.text
    assert client.get(f"/bills/{bill_id}/files", headers=flow.manager_headers).json() == []
    assert db_session.execute(select(StoredFile)).scalars().all() == []
    assert _keys(clean_storage) == set()

    # A file whose bytes do not match its declared type is refused too.
    disguised = _upload(
        client,
        flow.manager_headers,
        bill_id,
        [("invoice.pdf", b"MZ\x90\x00 not a pdf", "application/pdf")],
    )
    assert disguised.status_code == 415, disguised.text
    assert _keys(clean_storage) == set()

    # A file over the 30 MB limit is refused, and again nothing is stored.
    oversized = _upload(
        client,
        flow.manager_headers,
        bill_id,
        [("huge.pdf", PDF_BYTES + b"\x00" * (30 * 1024 * 1024), "application/pdf")],
    )
    assert oversized.status_code == 413, oversized.text
    assert _keys(clean_storage) == set()

    # The bill is still usable: a valid upload afterwards succeeds.
    ok = _upload(
        client, flow.manager_headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    )
    assert ok.status_code == 201, ok.text
    assert len(_keys(clean_storage)) == 1


def test_deleting_a_bill_removes_its_attachment_rows(
    client, db_session, bootstrap_admin, clean_storage: StorageBackend
):
    """The association rows cascade, so no orphan metadata is left behind."""
    flow = provision_workflow(client, bootstrap_admin)
    bill = _issue_bill(client, flow.manager_headers, flow.apartment["id"])
    bill_id = bill["id"]
    uploaded = _upload(
        client, flow.manager_headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    )
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()[0]["id"]

    # The bill row is removed directly (the API has no bill delete endpoint),
    # which is what the cascade is there for.
    bill_row = db_session.execute(select(Bill).where(Bill.id == bill_id)).scalar_one()
    db_session.delete(bill_row)
    db_session.commit()

    # The file row survives (it is generic and may be attached elsewhere), but
    # the association is gone, so the file is no longer reachable through a bill.
    assert (
        db_session.execute(select(StoredFile).where(StoredFile.id == file_id)).scalar_one_or_none()
        is not None
    )
    assert client.get(f"/bills/{bill_id}/files", headers=flow.manager_headers).status_code == 404


def _keys(storage: StorageBackend) -> set[str]:
    """Return the object keys the store currently holds.

    The in-memory backend exposes its dictionary; the S3 backend is listed
    through boto3. Both are used so the same assertions work whichever backend
    the workflow runs against.
    """
    objects = getattr(storage, "_objects", None)
    if objects is not None:
        return set(objects)
    client = getattr(storage, "_client", None)
    bucket = getattr(storage, "_bucket", None)
    if client is None or bucket is None:  # pragma: no cover - defensive
        pytest.skip("the configured storage backend cannot be listed")
    listing = client.list_objects_v2(Bucket=bucket)
    return {entry["Key"] for entry in listing.get("Contents", [])}
