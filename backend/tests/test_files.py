"""Tests for the file attachment endpoints (bill attachments).

Covers the upload path (single and multiple files, the 30 MB limit, the content
type allowlist, and the magic-byte check), the atomicity guarantee (a rejected
request stores nothing), the download path (headers and streaming), the hard
delete, and the role boundaries for all three roles.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models import (
    ManagerAssignment,
    StoredFile,
    UnitAssignment,
    User,
    UserRole,
)
from app.storage import MemoryStorage
from tests.conftest import PropertyTree

TOMORROW = date.today() + timedelta(days=1)

# Minimal byte sequences that satisfy the magic-byte check for each format.
PDF_BYTES = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP_BYTES = b"RIFF" + (36).to_bytes(4, "little") + b"WEBP" + b"\x00" * 32


def _create_bill(
    client: TestClient,
    headers: dict[str, str],
    *,
    unit_id: int,
    description: str = "Monthly rent",
) -> int:
    response = client.post(
        "/bills",
        json={
            "unit_id": unit_id,
            "amount": "120.50",
            "description": description,
            "due_date": TOMORROW.isoformat(),
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _upload(
    client: TestClient,
    headers: dict[str, str],
    bill_id: int,
    files: list[tuple[str, bytes, str]],
):
    return client.post(
        f"/bills/{bill_id}/files",
        files=[("files", (name, content, content_type)) for name, content, content_type in files],
        headers=headers,
    )


@pytest.fixture
def manager_bill(
    api_client: TestClient,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
    assign_manager: Callable[..., ManagerAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> tuple[User, dict[str, str], PropertyTree, int]:
    """A manager with a community, a bill on its apartment, and auth headers."""
    manager = create_user("manager@efinges.test", role=UserRole.MANAGER)
    tree = create_property_tree()
    assign_manager(manager, tree.community)
    headers = auth_token(manager)
    bill_id = _create_bill(api_client, headers, unit_id=tree.apartment.id)
    return manager, headers, tree, bill_id


# --- Upload -----------------------------------------------------------------


def test_manager_uploads_one_file(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
) -> None:
    _, headers, _, bill_id = manager_bill

    response = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert len(body) == 1
    assert body[0]["original_filename"] == "invoice.pdf"
    assert body[0]["content_type"] == "application/pdf"
    assert body[0]["size_bytes"] == len(PDF_BYTES)
    assert len(body[0]["checksum_sha256"]) == 64
    # The object really landed in the store.
    assert any(key.startswith("tenants/default/bills/") for key in storage._objects)


def test_manager_uploads_several_files_at_once(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill

    response = _upload(
        api_client,
        headers,
        bill_id,
        [
            ("invoice.pdf", PDF_BYTES, "application/pdf"),
            ("receipt.png", PNG_BYTES, "image/png"),
            ("photo.jpg", JPEG_BYTES, "image/jpeg"),
        ],
    )

    assert response.status_code == 201, response.text
    assert [row["original_filename"] for row in response.json()] == [
        "invoice.pdf",
        "receipt.png",
        "photo.jpg",
    ]


def test_uploaded_files_appear_on_the_bill(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    _upload(api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")])

    response = api_client.get(f"/bills/{bill_id}", headers=headers)

    assert response.status_code == 200
    assert [row["original_filename"] for row in response.json()["files"]] == ["invoice.pdf"]


def test_bill_without_files_reports_an_empty_list(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill

    response = api_client.get(f"/bills/{bill_id}", headers=headers)

    assert response.json()["files"] == []


def test_upload_rejects_a_file_over_the_limit(
    api_client: TestClient,
    api_app,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
) -> None:
    _, headers, _, bill_id = manager_bill
    api_app.state.settings.file_max_size_bytes = 1024
    oversized = PDF_BYTES + b"x" * 2048

    response = _upload(api_client, headers, bill_id, [("big.pdf", oversized, "application/pdf")])

    assert response.status_code == 413
    # Nothing was stored: no object and no row.
    assert storage._objects == {}


def test_upload_rejects_an_unsupported_content_type(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
) -> None:
    _, headers, _, bill_id = manager_bill

    response = _upload(
        api_client, headers, bill_id, [("script.sh", b"#!/bin/sh\n", "application/x-sh")]
    )

    assert response.status_code == 415
    assert storage._objects == {}


def test_upload_rejects_content_that_does_not_match_its_type(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
) -> None:
    """A renamed executable declared as a PDF is rejected by the magic-byte check."""
    _, headers, _, bill_id = manager_bill

    response = _upload(
        api_client, headers, bill_id, [("fake.pdf", b"MZ\x90\x00executable", "application/pdf")]
    )

    assert response.status_code == 415
    assert storage._objects == {}


def test_a_rejected_file_stores_none_of_the_batch(
    api_client: TestClient,
    api_app,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
    db_session: Session,
) -> None:
    """Atomicity: one bad file in the batch means nothing is stored at all."""
    _, headers, _, bill_id = manager_bill
    api_app.state.settings.file_max_size_bytes = 1024

    response = _upload(
        api_client,
        headers,
        bill_id,
        [
            ("good.pdf", PDF_BYTES, "application/pdf"),
            ("big.pdf", PDF_BYTES + b"x" * 2048, "application/pdf"),
        ],
    )

    assert response.status_code == 413
    assert storage._objects == {}
    assert db_session.query(StoredFile).count() == 0


def test_upload_requires_at_least_one_file(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill

    response = api_client.post(f"/bills/{bill_id}/files", files=[], headers=headers)

    assert response.status_code == 422


def test_upload_to_an_unknown_bill_is_404(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, _ = manager_bill

    response = _upload(api_client, headers, 9999, [("invoice.pdf", PDF_BYTES, "application/pdf")])

    assert response.status_code == 404


def test_resident_cannot_upload(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, _, tree, bill_id = manager_bill
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.apartment)

    response = _upload(
        api_client,
        auth_token(resident),
        bill_id,
        [("invoice.pdf", PDF_BYTES, "application/pdf")],
    )

    assert response.status_code == 403


def test_manager_cannot_upload_to_an_unmanaged_bill(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, _, _, bill_id = manager_bill
    outsider = create_user("outsider@efinges.test", role=UserRole.MANAGER)

    response = _upload(
        api_client,
        auth_token(outsider),
        bill_id,
        [("invoice.pdf", PDF_BYTES, "application/pdf")],
    )

    assert response.status_code == 403


# --- Listing ----------------------------------------------------------------


def test_list_returns_the_bills_attachments(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    _upload(api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")])

    response = api_client.get(f"/bills/{bill_id}/files", headers=headers)

    assert response.status_code == 200
    assert [row["original_filename"] for row in response.json()] == ["invoice.pdf"]


def test_resident_lists_attachments_of_their_own_bill(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, tree, bill_id = manager_bill
    _upload(api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")])
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.apartment)

    response = api_client.get(f"/bills/{bill_id}/files", headers=auth_token(resident))

    assert response.status_code == 200
    assert len(response.json()) == 1


def test_resident_cannot_list_another_units_attachments(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, tree, bill_id = manager_bill
    _upload(api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")])
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.garage)

    response = api_client.get(f"/bills/{bill_id}/files", headers=auth_token(resident))

    assert response.status_code == 404


# --- Download ---------------------------------------------------------------


def test_download_returns_the_bytes_with_attachment_headers(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]

    response = api_client.get(f"/files/{file_id}", headers=headers)

    assert response.status_code == 200
    assert response.content == PDF_BYTES
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == (
        "attachment; filename=\"invoice.pdf\"; filename*=UTF-8''invoice.pdf"
    )


def test_download_handles_a_non_ascii_filename(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    """A latin-1-incompatible name must not break the header (RFC 6266)."""

    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("factura año.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]

    response = api_client.get(f"/files/{file_id}", headers=headers)

    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    # The ASCII fallback keeps the header encodable; the extended parameter
    # carries the real name for clients that understand it.
    assert 'filename="factura a_o.pdf"' in disposition
    assert "filename*=UTF-8''factura%20a%C3%B1o.pdf" in disposition


def test_download_sanitizes_a_crafted_filename(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client,
        headers,
        bill_id,
        [('evil"\r\nX-Injected: 1.pdf', PDF_BYTES, "application/pdf")],
    ).json()[0]["id"]

    response = api_client.get(f"/files/{file_id}", headers=headers)

    assert response.status_code == 200
    assert "\r" not in response.headers["content-disposition"]
    assert "\n" not in response.headers["content-disposition"]
    assert "X-Injected" not in response.headers


def test_resident_downloads_a_file_on_their_own_unit(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, tree, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.apartment)

    response = api_client.get(f"/files/{file_id}", headers=auth_token(resident))

    assert response.status_code == 200
    assert response.content == PDF_BYTES


def test_resident_cannot_download_another_units_file(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, tree, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.garage)

    response = api_client.get(f"/files/{file_id}", headers=auth_token(resident))

    assert response.status_code == 404


def test_download_of_an_unknown_file_is_404(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, _ = manager_bill

    response = api_client.get("/files/9999", headers=headers)

    assert response.status_code == 404


# --- Delete -----------------------------------------------------------------


def test_manager_deletes_a_file_and_the_object_is_gone(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    storage: MemoryStorage,
    db_session: Session,
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    key = db_session.query(StoredFile).one().storage_key

    response = api_client.delete(f"/files/{file_id}", headers=headers)

    assert response.status_code == 204
    assert key not in storage
    assert db_session.query(StoredFile).count() == 0


def test_deleted_file_is_no_longer_on_the_bill(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]

    api_client.delete(f"/files/{file_id}", headers=headers)

    response = api_client.get(f"/bills/{bill_id}", headers=headers)
    assert response.json()["files"] == []


def test_resident_cannot_delete_a_file(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    assign_unit: Callable[..., UnitAssignment],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, tree, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    resident = create_user("resident@efinges.test")
    assign_unit(resident, tree.apartment)

    response = api_client.delete(f"/files/{file_id}", headers=auth_token(resident))

    assert response.status_code == 403


def test_manager_cannot_delete_a_file_outside_their_communities(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    outsider = create_user("outsider@efinges.test", role=UserRole.MANAGER)

    response = api_client.delete(f"/files/{file_id}", headers=auth_token(outsider))

    assert response.status_code == 404


def test_administrator_deletes_any_file(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
    create_user: Callable[..., User],
    auth_token: Callable[[User], dict[str, str]],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]
    admin = create_user("admin@efinges.test", role=UserRole.ADMINISTRATOR)

    response = api_client.delete(f"/files/{file_id}", headers=auth_token(admin))

    assert response.status_code == 204


# --- Authentication ---------------------------------------------------------


def test_upload_requires_a_token(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, _, _, bill_id = manager_bill

    response = _upload(api_client, {}, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")])

    assert response.status_code == 401


def test_download_requires_a_token(
    api_client: TestClient,
    manager_bill: tuple[User, dict[str, str], PropertyTree, int],
) -> None:
    _, headers, _, bill_id = manager_bill
    file_id = _upload(
        api_client, headers, bill_id, [("invoice.pdf", PDF_BYTES, "application/pdf")]
    ).json()[0]["id"]

    response = api_client.get(f"/files/{file_id}")

    assert response.status_code == 401
