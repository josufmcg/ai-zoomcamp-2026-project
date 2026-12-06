"""Tests for the tenant migration fan-out (see docs/multitenancy.md).

The fan-out logic is exercised with a fake runner so no database is touched:
the tests assert which tenant URLs were migrated, that disabled tenants are
skipped by default, and that one failure does not stop the rest.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.tenants import ControlBase, Tenant, TenantRegistry, TenantStatus
from scripts.migrate_tenants import MigrationSummary, run_migrations


class _RecordingRunner:
    """A fake migration runner that records the URLs it was asked to migrate."""

    def __init__(self, fail_for: set[str] | None = None) -> None:
        self.urls: list[str] = []
        self._fail_for = fail_for or set()

    def __call__(self, database_url: str) -> None:
        self.urls.append(database_url)
        if database_url in self._fail_for:
            raise RuntimeError(f"boom: {database_url}")


@pytest.fixture
def control_factory() -> Iterator[sessionmaker[Session]]:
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


def _add(factory: sessionmaker[Session], slug: str, status: TenantStatus) -> None:
    with factory() as session:
        session.add(
            Tenant(
                slug=slug,
                name=slug.title(),
                database_url=f"postgresql+psycopg://host/{slug}",
                status=status,
            )
        )
        session.commit()


def test_static_registry_migrates_every_tenant() -> None:
    registry = TenantRegistry(
        static_tenants={
            "acme": "postgresql+psycopg://host/acme",
            "beta": "postgresql+psycopg://host/beta",
        }
    )
    runner = _RecordingRunner()

    summary = run_migrations(registry, runner)

    assert summary.ok is True
    assert summary.migrated == ["acme", "beta"]
    assert runner.urls == [
        "postgresql+psycopg://host/acme",
        "postgresql+psycopg://host/beta",
    ]


def test_disabled_tenants_are_skipped_by_default(
    control_factory: sessionmaker[Session],
) -> None:
    _add(control_factory, "acme", TenantStatus.ACTIVE)
    _add(control_factory, "beta", TenantStatus.DISABLED)
    registry = TenantRegistry(session_factory=control_factory)
    runner = _RecordingRunner()

    summary = run_migrations(registry, runner)

    assert summary.migrated == ["acme"]
    assert summary.skipped == ["beta"]
    assert runner.urls == ["postgresql+psycopg://host/acme"]


def test_disabled_tenants_can_be_included(
    control_factory: sessionmaker[Session],
) -> None:
    _add(control_factory, "acme", TenantStatus.ACTIVE)
    _add(control_factory, "beta", TenantStatus.DISABLED)
    registry = TenantRegistry(session_factory=control_factory)
    runner = _RecordingRunner()

    summary = run_migrations(registry, runner, include_disabled=True)

    assert summary.migrated == ["acme", "beta"]
    assert summary.skipped == []


def test_one_failure_does_not_stop_the_fan_out() -> None:
    registry = TenantRegistry(
        static_tenants={
            "acme": "postgresql+psycopg://host/acme",
            "beta": "postgresql+psycopg://host/beta",
            "gamma": "postgresql+psycopg://host/gamma",
        }
    )
    runner = _RecordingRunner(fail_for={"postgresql+psycopg://host/beta"})

    summary = run_migrations(registry, runner)

    assert summary.ok is False
    assert summary.migrated == ["acme", "gamma"]
    assert summary.failed == [("beta", "boom: postgresql+psycopg://host/beta")]
    # Every tenant was still attempted.
    assert len(runner.urls) == 3


def test_empty_registry_is_a_noop() -> None:
    runner = _RecordingRunner()

    summary = run_migrations(TenantRegistry(), runner)

    assert summary == MigrationSummary()
    assert runner.urls == []
