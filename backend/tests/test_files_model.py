"""Tests for the stored-file model and its access rules.

Covers the ``files`` table constraints (unique object key, positive size), the
many-to-many relation to bills, the cascade behavior, and the
:func:`app.access.can_read_file` / :func:`app.access.can_delete_file` rules for
all three roles.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import access
from app.models import (
    Bill,
    BillStatus,
    ManagerAssignment,
    StoredFile,
    Unit,
    UnitAssignment,
    User,
    UserRole,
)
from tests.conftest import PropertyTree

TOMORROW = date.today() + timedelta(days=1)


def _make_file(
    db_session: Session,
    *,
    uploader: User,
    key: str = "tenants/default/bills/1/abc.pdf",
    size_bytes: int = 10,
) -> StoredFile:
    """Insert a stored-file row directly, for constraint and access tests."""
    stored = StoredFile(
        storage_key=key,
        original_filename="invoice.pdf",
        content_type="application/pdf",
        size_bytes=size_bytes,
        checksum_sha256="a" * 64,
        uploaded_by_id=uploader.id,
    )
    db_session.add(stored)
    db_session.commit()
    db_session.refresh(stored)
    return stored


def _make_bill(db_session: Session, unit: Unit) -> Bill:
    """Insert a bill for ``unit`` directly."""
    bill = Bill(
        unit_id=unit.id,
        amount="100.00",
        description="Monthly rent",
        issue_date=date.today(),
        due_date=TOMORROW,
        status=BillStatus.PENDING,
    )
    db_session.add(bill)
    db_session.commit()
    db_session.refresh(bill)
    return bill


# --- Model constraints ------------------------------------------------------


def test_storage_key_must_be_unique(
    db_session: Session,
    create_user: Callable[..., User],
) -> None:
    uploader = create_user("uploader@efinges.test")
    _make_file(db_session, uploader=uploader, key="tenants/default/bills/1/same.pdf")

    with pytest.raises(IntegrityError):
        _make_file(db_session, uploader=uploader, key="tenants/default/bills/1/same.pdf")


def test_size_must_be_positive(
    db_session: Session,
    create_user: Callable[..., User],
) -> None:
    uploader = create_user("uploader@efinges.test")

    with pytest.raises(IntegrityError):
        _make_file(db_session, uploader=uploader, key="k0", size_bytes=0)


def test_file_can_be_attached_to_a_bill(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
) -> None:
    uploader = create_user("uploader@efinges.test")
    tree = create_property_tree()
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=uploader)

    stored.bills.append(bill)
    db_session.commit()
    db_session.refresh(bill)

    assert [row.id for row in bill.files] == [stored.id]
    assert [row.id for row in stored.bills] == [bill.id]


def test_deleting_a_bill_removes_the_association_but_keeps_the_file(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
) -> None:
    uploader = create_user("uploader@efinges.test")
    tree = create_property_tree()
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=uploader)
    stored.bills.append(bill)
    db_session.commit()

    db_session.delete(bill)
    db_session.commit()

    assert db_session.get(StoredFile, stored.id) is not None


def test_bill_files_are_ordered_by_creation(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
) -> None:
    uploader = create_user("uploader@efinges.test")
    tree = create_property_tree()
    bill = _make_bill(db_session, tree.apartment)
    first = _make_file(db_session, uploader=uploader, key="k1")
    second = _make_file(db_session, uploader=uploader, key="k2")
    bill.files.extend([first, second])
    db_session.commit()

    db_session.refresh(bill)

    assert [row.id for row in bill.files] == [first.id, second.id]


# --- Access rules -----------------------------------------------------------


def test_administrator_reads_and_deletes_any_file(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
) -> None:
    admin = create_user("admin@efinges.test", role=UserRole.ADMINISTRATOR)
    owner = create_user("owner@efinges.test")
    tree = create_property_tree()
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=owner)
    stored.bills.append(bill)
    db_session.commit()

    assert access.can_read_file(db_session, admin, stored) is True
    assert access.can_delete_file(db_session, admin, stored) is True


def test_resident_reads_a_file_on_their_own_unit(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
    assign_unit: Callable[..., UnitAssignment],
) -> None:
    resident = create_user("resident@efinges.test")
    manager = create_user("manager@efinges.test", role=UserRole.MANAGER)
    tree = create_property_tree()
    assign_unit(resident, tree.apartment)
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=manager)
    stored.bills.append(bill)
    db_session.commit()

    assert access.can_read_file(db_session, resident, stored) is True
    # A resident may read but never delete an attachment.
    assert access.can_delete_file(db_session, resident, stored) is False


def test_resident_cannot_read_a_file_on_another_unit(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
    assign_unit: Callable[..., UnitAssignment],
) -> None:
    resident = create_user("resident@efinges.test")
    manager = create_user("manager@efinges.test", role=UserRole.MANAGER)
    tree = create_property_tree()
    assign_unit(resident, tree.garage)
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=manager)
    stored.bills.append(bill)
    db_session.commit()

    assert access.can_read_file(db_session, resident, stored) is False


def test_manager_reads_and_deletes_a_file_in_a_managed_community(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
    assign_manager: Callable[..., ManagerAssignment],
) -> None:
    manager = create_user("manager@efinges.test", role=UserRole.MANAGER)
    tree = create_property_tree()
    assign_manager(manager, tree.community)
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=manager)
    stored.bills.append(bill)
    db_session.commit()

    assert access.can_read_file(db_session, manager, stored) is True
    assert access.can_delete_file(db_session, manager, stored) is True


def test_manager_cannot_touch_a_file_outside_their_communities(
    db_session: Session,
    create_user: Callable[..., User],
    create_property_tree: Callable[..., PropertyTree],
) -> None:
    manager = create_user("manager@efinges.test", role=UserRole.MANAGER)
    other = create_user("other@efinges.test", role=UserRole.MANAGER)
    tree = create_property_tree()
    bill = _make_bill(db_session, tree.apartment)
    stored = _make_file(db_session, uploader=other)
    stored.bills.append(bill)
    db_session.commit()

    assert access.can_read_file(db_session, manager, stored) is False
    assert access.can_delete_file(db_session, manager, stored) is False


def test_unattached_file_is_visible_only_to_its_uploader(
    db_session: Session,
    create_user: Callable[..., User],
) -> None:
    uploader = create_user("uploader@efinges.test")
    stranger = create_user("stranger@efinges.test")
    stored = _make_file(db_session, uploader=uploader)

    assert access.can_read_file(db_session, uploader, stored) is True
    assert access.can_delete_file(db_session, uploader, stored) is True
    assert access.can_read_file(db_session, stranger, stored) is False
    assert access.can_delete_file(db_session, stranger, stored) is False
