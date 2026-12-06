"""Alembic environment for the control-plane database (see docs/multitenancy.md).

This environment migrates the ``efinges_control`` database that stores the
tenant registry. It is intentionally separate from the tenant domain schema
(``alembic/env.py``): the control plane has its own declarative base
(:class:`app.tenants.base.ControlBase`) and its own version table, so the two
sets of migrations never interfere.

The database URL comes from the application settings
(``CONTROL_DATABASE_URL``) rather than from ``alembic_control.ini``, so
migrations and the running application always target the same database.
"""

from __future__ import annotations

from logging.config import fileConfig

from sqlalchemy import engine_from_config, pool

from alembic import context

# Import the control-plane models so every table is registered on
# ControlBase.metadata.
from app.config import get_settings
from app.tenants import models as _models  # noqa: F401  (imported for side effects)
from app.tenants.base import ControlBase

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Inject the control-plane database URL into the Alembic configuration. When it
# is unset, fall back to the development database so `alembic_control` still
# runs locally; production must set CONTROL_DATABASE_URL explicitly.
settings = get_settings()
config.set_main_option(
    "sqlalchemy.url",
    settings.control_database_url or settings.database_url,
)

target_metadata = ControlBase.metadata


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode, emitting SQL to stdout."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode against a live database connection."""
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
