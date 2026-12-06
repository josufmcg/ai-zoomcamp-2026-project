"""create tenants registry

Creates the ``tenants`` table in the control-plane database (see
``docs/multitenancy.md``). Each row maps a tenant slug to the connection string
of that tenant's database, plus a status and an optional custom domain.

The status is restricted to active or disabled: a native enum on PostgreSQL, a
``VARCHAR`` with a ``CHECK`` constraint on SQLite.

Revision ID: c1a2b3d4e5f6
Revises:
Create Date: 2026-12-06 10:00:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c1a2b3d4e5f6"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The tenant status enum. On PostgreSQL this is a native enum type; SQLAlchemy
# creates it when the `tenants` table is created and we drop it explicitly in
# downgrade. On SQLite it becomes a VARCHAR with a CHECK constraint created as
# part of the table.
tenant_status = sa.Enum(
    "active",
    "disabled",
    name="tenant_status",
    create_constraint=True,
)


def upgrade() -> None:
    op.create_table(
        "tenants",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("slug", sa.String(length=63), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("database_url", sa.String(length=1024), nullable=False),
        sa.Column("status", tenant_status, nullable=False),
        sa.Column("custom_domain", sa.String(length=255), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("(CURRENT_TIMESTAMP)"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
        sa.UniqueConstraint("custom_domain"),
    )


def downgrade() -> None:
    op.drop_table("tenants")
    # Drop the native enum type explicitly on PostgreSQL; on SQLite the type is
    # a VARCHAR with a CHECK constraint that is removed with the table.
    tenant_status.drop(op.get_bind(), checkfirst=True)
