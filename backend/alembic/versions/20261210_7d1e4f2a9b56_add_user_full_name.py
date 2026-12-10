"""add user full name

Adds the optional ``full_name`` column to ``users`` so the manager screens can
show and search a resident by name instead of only by email address. The column
is nullable: accounts are seeded from the firm's own directory, which may only
supply an email, so existing rows stay valid without a backfill.

Revision ID: 7d1e4f2a9b56
Revises: 3c9f1a7b2d84
Create Date: 2026-12-10 21:05:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7d1e4f2a9b56"
down_revision: str | None = "3c9f1a7b2d84"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable, so no server default and no backfill are needed: an existing
    # account simply has no name until an administrator sets one.
    op.add_column("users", sa.Column("full_name", sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "full_name")
