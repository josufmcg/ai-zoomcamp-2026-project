"""Tenant registry model (see docs/multitenancy.md).

A :class:`Tenant` is a property management firm (*gestoría*) with its own
database. The registry lives in the control-plane database and maps a stable
``slug`` to the connection string of that tenant's database, plus a status and
an optional custom domain.

The model is deliberately small: it is the only thing the application needs to
route a request to the right database, and it is the seam that later allows a
tenant to be pointed at a dedicated database or instance without touching
domain logic.
"""

from __future__ import annotations

import enum
import re
from datetime import datetime

from sqlalchemy import DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.columns import enum_column
from app.tenants.base import ControlBase

# A slug is lowercase alphanumeric with single hyphens between groups, so it is
# safe to use as a DNS label (subdomain) and as part of a database name.
SLUG_PATTERN = re.compile(r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?$")


class TenantStatus(enum.StrEnum):
    """Whether a tenant may serve requests."""

    ACTIVE = "active"
    DISABLED = "disabled"


class Tenant(ControlBase):
    """One property management firm and the database that backs it."""

    __tablename__ = "tenants"

    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(63), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    database_url: Mapped[str] = mapped_column(String(1024), nullable=False)
    status: Mapped[TenantStatus] = enum_column(TenantStatus, "tenant_status")
    # Optional fully-qualified host mapped to this tenant, for firms that use
    # their own domain instead of a subdomain of the base domain.
    custom_domain: Mapped[str | None] = mapped_column(String(255), nullable=True, unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    @property
    def is_active(self) -> bool:
        """True when the tenant may serve requests."""
        return self.status is TenantStatus.ACTIVE

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return f"Tenant(id={self.id!r}, slug={self.slug!r}, status={self.status.value!r})"


def is_valid_slug(slug: str) -> bool:
    """Return True when ``slug`` is a valid tenant slug."""
    return bool(SLUG_PATTERN.match(slug))


def database_name_for_slug(slug: str) -> str:
    """Return the conventional database name for ``slug``.

    Hyphens are not valid in an unquoted PostgreSQL identifier, so they are
    replaced with underscores: ``acme-gestoria`` -> ``efinges_tenant_acme_gestoria``.
    """
    return f"efinges_tenant_{slug.replace('-', '_')}"
