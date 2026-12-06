"""Fan out Alembic migrations across every tenant database (see docs/multitenancy.md).

Tenant databases share one schema, so they are migrated by iterating the tenant
registry and running ``alembic upgrade head`` against each tenant's database.
The control-plane database is migrated separately with its own environment
(``alembic_control.ini``).

The core :func:`run_migrations` takes a registry and a *runner* callable, so the
fan-out logic is testable without a real database: tests inject a fake runner
that records the URLs it was asked to migrate.

Run it with the stack up (or against a local SQLite file):

    make migrate-tenants

    # or directly:
    cd backend && uv run python -m scripts.migrate_tenants
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from alembic.config import Config

from alembic import command
from app.config import Settings, get_settings
from app.tenants import TenantRegistry

# A runner migrates one database URL to ``head`` and returns nothing. It is a
# seam so tests can observe the fan-out without touching a database.
MigrationRunner = Callable[[str], None]


@dataclass
class MigrationSummary:
    """The outcome of a fan-out run."""

    migrated: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    failed: list[tuple[str, str]] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        """True when no tenant failed to migrate."""
        return not self.failed


def alembic_runner(config_path: str = "alembic.ini") -> MigrationRunner:
    """Return a runner that migrates a URL with the tenant Alembic environment.

    The URL is injected into the Alembic config so the same environment migrates
    every tenant database in turn.
    """

    def _run(database_url: str) -> None:
        config = Config(config_path)
        config.set_main_option("sqlalchemy.url", database_url)
        command.upgrade(config, "head")

    return _run


def run_migrations(
    registry: TenantRegistry,
    runner: MigrationRunner,
    *,
    include_disabled: bool = False,
) -> MigrationSummary:
    """Migrate every tenant in ``registry`` with ``runner``.

    Disabled tenants are skipped unless ``include_disabled`` is set. A failure
    on one tenant is recorded and the fan-out continues, so one broken database
    does not block the rest; the caller decides what to do with the summary.
    """
    summary = MigrationSummary()
    for tenant in registry.list():
        if not tenant.is_active and not include_disabled:
            summary.skipped.append(tenant.slug)
            continue
        try:
            runner(tenant.database_url)
        except Exception as exc:  # noqa: BLE001 - report and continue the fan-out
            summary.failed.append((tenant.slug, str(exc)))
        else:
            summary.migrated.append(tenant.slug)
    return summary


def _registry_from_settings(settings: Settings) -> TenantRegistry:
    """Build the registry from the control database or the static fallback."""
    if settings.control_database_url:
        from app.database import Database

        control_database = Database(settings.control_database_url)
        return TenantRegistry.from_control_database(control_database)
    return TenantRegistry.from_settings(settings)


def main(argv: Sequence[str] | None = None) -> None:
    """Migrate every tenant database to ``head``."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--include-disabled",
        action="store_true",
        help="Also migrate tenants whose status is disabled.",
    )
    parser.add_argument(
        "--alembic-config",
        default="alembic.ini",
        help="Alembic config file for the tenant schema (default: alembic.ini).",
    )
    args = parser.parse_args(argv)

    settings = get_settings()
    registry = _registry_from_settings(settings)
    summary = run_migrations(
        registry,
        alembic_runner(args.alembic_config),
        include_disabled=args.include_disabled,
    )

    for slug in summary.migrated:
        print(f"migrated: {slug}")
    for slug in summary.skipped:
        print(f"skipped (disabled): {slug}")
    for slug, error in summary.failed:
        print(f"FAILED: {slug}: {error}")

    if not summary.ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
