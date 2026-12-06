"""Declarative base for the control-plane database (see docs/multitenancy.md).

The control plane stores the **tenant registry** (slug -> database) in its own
database, ``efinges_control``. It has a separate declarative base and a
separate Alembic environment (``backend/alembic_control/``) so control-plane
migrations never mix with the per-tenant domain schema.

Keeping the base separate also means importing the tenant registry does **not**
register the domain tables on the control-plane metadata, and vice versa.
"""

from __future__ import annotations

from sqlalchemy.orm import DeclarativeBase


class ControlBase(DeclarativeBase):
    """Declarative base for control-plane tables (the tenant registry)."""
