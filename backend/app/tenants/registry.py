"""Tenant registry: resolve a slug or host to a tenant record.

The registry is the single place that answers "which database backs this
tenant?". It has two sources, in priority order (see ``docs/multitenancy.md``):

1. **Control-plane database** (``CONTROL_DATABASE_URL``): the production source
   of truth, a ``tenants`` table that can be updated without redeploying.
2. **Static configuration** (``TENANTS``): a ``slug=database_url`` list used as
   the development fallback when no control database is configured.

Callers receive a lightweight :class:`TenantRecord` rather than the ORM object,
so the resolution and engine-cache code never depends on a live session.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import Database
from app.tenants.models import Tenant, TenantStatus


@dataclass(frozen=True)
class TenantRecord:
    """An immutable view of a tenant, safe to pass around a request."""

    slug: str
    name: str
    database_url: str
    status: TenantStatus = TenantStatus.ACTIVE
    custom_domain: str | None = None

    @property
    def is_active(self) -> bool:
        """True when the tenant may serve requests."""
        return self.status is TenantStatus.ACTIVE


class TenantRegistry:
    """Resolve tenants from the control database or the static fallback."""

    def __init__(
        self,
        *,
        static_tenants: dict[str, str] | None = None,
        session_factory: Callable[[], Session] | None = None,
    ) -> None:
        self._static = static_tenants or {}
        self._session_factory = session_factory

    @classmethod
    def from_settings(
        cls,
        settings: Settings,
        *,
        session_factory: Callable[[], Session] | None = None,
    ) -> TenantRegistry:
        """Build a registry from the application settings.

        ``session_factory`` is supplied by the application factory when a
        control database is configured; when it is ``None`` the static
        ``TENANTS`` list is used.
        """
        return cls(static_tenants=settings.static_tenants, session_factory=session_factory)

    @classmethod
    def from_control_database(cls, database: Database) -> TenantRegistry:
        """Build a registry backed by a control-plane :class:`Database`."""
        return cls(session_factory=database.session)

    @property
    def uses_control_database(self) -> bool:
        """True when the registry reads from the control-plane database."""
        return self._session_factory is not None

    def get(self, slug: str) -> TenantRecord | None:
        """Return the tenant with ``slug``, or ``None`` when unknown."""
        if self._session_factory is not None:
            return self._get_from_database(slug)
        return self._get_from_static(slug)

    def get_by_domain(self, host: str) -> TenantRecord | None:
        """Return the tenant mapped to ``host`` via ``custom_domain``.

        Only the control database can map custom domains; the static fallback
        has no domain column, so it always returns ``None``.
        """
        if self._session_factory is None:
            return None
        with self._session_factory() as session:
            tenant = session.scalar(select(Tenant).where(Tenant.custom_domain == host))
            return _to_record(tenant) if tenant is not None else None

    def list(self) -> list[TenantRecord]:
        """Return every tenant in the registry, ordered by slug."""
        if self._session_factory is not None:
            with self._session_factory() as session:
                tenants = session.scalars(select(Tenant).order_by(Tenant.slug)).all()
                return [_to_record(tenant) for tenant in tenants]
        return [
            TenantRecord(slug=slug, name=slug, database_url=url)
            for slug, url in sorted(self._static.items())
        ]

    def _get_from_database(self, slug: str) -> TenantRecord | None:
        session_factory = self._session_factory
        if session_factory is None:
            # ``get`` only routes here when a control database is configured.
            raise RuntimeError("the registry has no control database session factory")
        with session_factory() as session:
            tenant = session.scalar(select(Tenant).where(Tenant.slug == slug))
            return _to_record(tenant) if tenant is not None else None

    def _get_from_static(self, slug: str) -> TenantRecord | None:
        database_url = self._static.get(slug)
        if database_url is None:
            return None
        return TenantRecord(slug=slug, name=slug, database_url=database_url)


def _to_record(tenant: Tenant) -> TenantRecord:
    """Convert an ORM :class:`Tenant` into an immutable record."""
    return TenantRecord(
        slug=tenant.slug,
        name=tenant.name,
        database_url=tenant.database_url,
        status=tenant.status,
        custom_domain=tenant.custom_domain,
    )
