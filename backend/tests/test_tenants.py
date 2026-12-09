"""Tests for the tenant registry (see docs/multitenancy.md).

The registry resolves a slug (or custom domain) to a tenant record from either
the control-plane database or the static ``TENANTS`` fallback. These tests
cover both sources, the unknown/disabled cases, and the slug helpers.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.tenants import (
    ControlBase,
    Tenant,
    TenantRegistry,
    TenantStatus,
    database_name_for_slug,
    is_valid_slug,
)


@pytest.fixture
def control_session_factory() -> Iterator[sessionmaker[Session]]:
    """An in-memory control database with the registry table created."""
    engine = create_engine(
        "sqlite:///:memory:",
        future=True,
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    ControlBase.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, class_=Session)
    try:
        yield factory
    finally:
        engine.dispose()


def _add_tenant(
    factory: sessionmaker[Session],
    *,
    slug: str,
    database_url: str,
    status: TenantStatus = TenantStatus.ACTIVE,
    custom_domain: str | None = None,
) -> None:
    with factory() as session:
        session.add(
            Tenant(
                slug=slug,
                name=slug.title(),
                database_url=database_url,
                status=status,
                custom_domain=custom_domain,
            )
        )
        session.commit()


# --- Static fallback -------------------------------------------------------


def test_static_registry_resolves_a_known_slug() -> None:
    registry = TenantRegistry(static_tenants={"acme": "postgresql+psycopg://host/acme"})

    record = registry.get("acme")

    assert record is not None
    assert record.slug == "acme"
    assert record.database_url == "postgresql+psycopg://host/acme"
    assert record.is_active is True
    assert registry.uses_control_database is False


def test_static_registry_returns_none_for_unknown_slug() -> None:
    registry = TenantRegistry(static_tenants={"acme": "postgresql+psycopg://host/acme"})

    assert registry.get("missing") is None


def test_static_registry_lists_tenants_sorted() -> None:
    registry = TenantRegistry(
        static_tenants={
            "beta": "postgresql+psycopg://host/beta",
            "acme": "postgresql+psycopg://host/acme",
        }
    )

    assert [record.slug for record in registry.list()] == ["acme", "beta"]


def test_static_registry_has_no_custom_domain_lookup() -> None:
    registry = TenantRegistry(static_tenants={"acme": "postgresql+psycopg://host/acme"})

    assert registry.get_by_domain("comunidades-acme.es") is None


def test_registry_from_settings_uses_static_tenants() -> None:
    settings = Settings(_env_file=None, tenants="acme=postgresql+psycopg://host/acme")

    registry = TenantRegistry.from_settings(settings)

    assert registry.uses_control_database is False
    assert registry.get("acme") is not None


def test_database_lookup_without_a_session_factory_raises() -> None:
    """The guard replaces an ``assert`` so ``python -O`` cannot skip it."""

    registry = TenantRegistry(static_tenants={"acme": "postgresql+psycopg://host/acme"})

    with pytest.raises(RuntimeError, match="no control database session factory"):
        registry._get_from_database("acme")


# --- Control database ------------------------------------------------------


def test_control_registry_resolves_a_known_slug(
    control_session_factory: sessionmaker[Session],
) -> None:
    _add_tenant(control_session_factory, slug="acme", database_url="postgresql+psycopg://host/acme")
    registry = TenantRegistry(session_factory=control_session_factory)

    record = registry.get("acme")

    assert record is not None
    assert record.slug == "acme"
    assert record.database_url == "postgresql+psycopg://host/acme"
    assert registry.uses_control_database is True


def test_control_registry_returns_none_for_unknown_slug(
    control_session_factory: sessionmaker[Session],
) -> None:
    registry = TenantRegistry(session_factory=control_session_factory)

    assert registry.get("missing") is None


def test_control_registry_reports_a_disabled_tenant(
    control_session_factory: sessionmaker[Session],
) -> None:
    _add_tenant(
        control_session_factory,
        slug="acme",
        database_url="postgresql+psycopg://host/acme",
        status=TenantStatus.DISABLED,
    )
    registry = TenantRegistry(session_factory=control_session_factory)

    record = registry.get("acme")

    assert record is not None
    assert record.is_active is False


def test_control_registry_resolves_a_custom_domain(
    control_session_factory: sessionmaker[Session],
) -> None:
    _add_tenant(
        control_session_factory,
        slug="acme",
        database_url="postgresql+psycopg://host/acme",
        custom_domain="comunidades-acme.es",
    )
    registry = TenantRegistry(session_factory=control_session_factory)

    record = registry.get_by_domain("comunidades-acme.es")

    assert record is not None
    assert record.slug == "acme"


def test_control_registry_lists_tenants_sorted(
    control_session_factory: sessionmaker[Session],
) -> None:
    _add_tenant(control_session_factory, slug="beta", database_url="postgresql+psycopg://host/beta")
    _add_tenant(control_session_factory, slug="acme", database_url="postgresql+psycopg://host/acme")
    registry = TenantRegistry(session_factory=control_session_factory)

    assert [record.slug for record in registry.list()] == ["acme", "beta"]


# --- Slug helpers ----------------------------------------------------------


@pytest.mark.parametrize("slug", ["acme", "acme-gestoria", "a1", "tenant-2026"])
def test_valid_slugs(slug: str) -> None:
    assert is_valid_slug(slug) is True


@pytest.mark.parametrize("slug", ["Acme", "acme_gestoria", "-acme", "acme-", "", "ac me"])
def test_invalid_slugs(slug: str) -> None:
    assert is_valid_slug(slug) is False


def test_database_name_replaces_hyphens() -> None:
    assert database_name_for_slug("acme-gestoria") == "efinges_tenant_acme_gestoria"
    assert database_name_for_slug("acme") == "efinges_tenant_acme"
