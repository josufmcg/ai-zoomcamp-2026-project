"""Row-level access rules for properties (backlog task 8).

Three roles see three different property trees:

* **Administrator** - everything, everywhere.
* **Manager** - only the communities they are assigned to, and the buildings
  and units inside them.
* **Resident** - only the units assigned to them personally.

The scoping questions ("which communities may this user write to?", "is this
unit theirs?") are answered here and nowhere else, so the routers stay thin and
the rule cannot drift between endpoints. A sentinel is used for the
administrator case: :func:`writable_community_ids` returns ``None`` (not an
empty set) to mean *unrestricted*, because "no restrictions" and "no
communities" must never be confused.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Building,
    ManagerAssignment,
    StoredFile,
    Unit,
    UnitAssignment,
    User,
    UserRole,
)


def is_administrator(user: User) -> bool:
    """Return True when ``user`` has global scope."""
    return user.role is UserRole.ADMINISTRATOR


def managed_community_ids(session: Session, user: User) -> set[int]:
    """Return the communities a manager is assigned to (empty for others)."""
    if user.role is not UserRole.MANAGER:
        return set()
    return set(
        session.scalars(
            select(ManagerAssignment.community_id).where(ManagerAssignment.manager_id == user.id)
        ).all()
    )


def writable_community_ids(session: Session, user: User) -> set[int] | None:
    """Return the communities ``user`` may write to.

    ``None`` means unrestricted (administrator). An empty set means the user
    may write to nothing (an unassigned manager).
    """
    if is_administrator(user):
        return None
    return managed_community_ids(session, user)


def readable_community_ids(session: Session, user: User) -> set[int] | None:
    """Return the communities ``user`` may read.

    Administrators get ``None`` (all). Managers get the communities they are
    assigned to. Residents get the communities that contain at least one of
    their units.
    """
    if is_administrator(user):
        return None
    if user.role is UserRole.MANAGER:
        return managed_community_ids(session, user)
    return set(
        session.scalars(
            select(Building.community_id)
            .join(Unit, Unit.building_id == Building.id)
            .join(UnitAssignment, UnitAssignment.unit_id == Unit.id)
            .where(UnitAssignment.user_id == user.id)
            .distinct()
        ).all()
    )


def resident_unit_ids(session: Session, user: User) -> set[int]:
    """Return the ids of the units assigned to ``user``."""
    return set(
        session.scalars(
            select(UnitAssignment.unit_id).where(UnitAssignment.user_id == user.id)
        ).all()
    )


def can_write_community(session: Session, user: User, community_id: int) -> bool:
    """Return True when ``user`` may create or change properties there."""
    allowed = writable_community_ids(session, user)
    return allowed is None or community_id in allowed


def can_write_building(session: Session, user: User, building: Building) -> bool:
    """Return True when ``user`` may change ``building``."""
    return can_write_community(session, user, building.community_id)


def can_write_unit(session: Session, user: User, unit: Unit) -> bool:
    """Return True when ``user`` may change ``unit`` and its bills."""
    building = session.get(Building, unit.building_id)
    if building is None:  # pragma: no cover - guarded by foreign keys
        return False
    return can_write_building(session, user, building)


def can_read_unit(session: Session, user: User, unit: Unit) -> bool:
    """Return True when ``user`` may read ``unit`` and its records.

    Managers need write access to the unit's community; residents need the
    unit to be assigned to them.
    """
    if user.role is UserRole.RESIDENT:
        return unit.id in resident_unit_ids(session, user)
    return can_write_unit(session, user, unit)


def can_comment_on_unit(session: Session, user: User, unit: Unit) -> bool:
    """Return True when ``user`` may join the unit's incidence threads.

    Same rule as reading the unit; named separately so callers express intent
    (a comment is a write, but residents may write to their own unit's thread)
    rather than reusing a helper whose name suggests read-only.
    """
    return can_read_unit(session, user, unit)


def can_read_file(session: Session, user: User, stored_file: StoredFile) -> bool:
    """Return True when ``user`` may download ``stored_file``.

    A file is readable when the user can read at least one bill it is attached
    to, so a resident reaches the attachments of their own units' bills and a
    manager reaches those of the communities they manage. An unattached file
    (one whose bill was deleted, or one uploaded before it was linked) is
    readable only by the person who uploaded it, so it never becomes public.
    """
    if is_administrator(user):
        return True
    if not stored_file.bills:
        return stored_file.uploaded_by_id == user.id
    return any(can_read_unit(session, user, bill.unit) for bill in stored_file.bills)


def can_delete_file(session: Session, user: User, stored_file: StoredFile) -> bool:
    """Return True when ``user`` may remove ``stored_file``.

    Administrators may remove anything. A manager may remove a file attached to
    a bill in a community they manage. The uploader may remove their own
    unattached file, so a failed or abandoned upload can be cleaned up without
    administrator involvement.
    """
    if is_administrator(user):
        return True
    if not stored_file.bills:
        return stored_file.uploaded_by_id == user.id
    return any(can_write_unit(session, user, bill.unit) for bill in stored_file.bills)
