"""add files and bill attachments

Adds the ``files`` table and the ``bill_files`` association table. A file row
holds the metadata for one object in the S3-compatible store (the object key,
the original filename, the content type, the size, and the SHA-256 checksum);
the bytes themselves live in the store, never in the database.

``bill_files`` is a plain many-to-many between bills and files, so a bill can
carry several attachments and the file table stays reusable for other entities
later. Both foreign keys cascade on delete, so removing a bill or a file row
removes the association automatically.

Revision ID: 3c9f1a7b2d84
Revises: 1f2a3b4c5d67
Create Date: 2026-12-09 09:30:00.000000

"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3c9f1a7b2d84"
down_revision: str | None = "1f2a3b4c5d67"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "files",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("storage_key", sa.String(length=512), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("checksum_sha256", sa.String(length=64), nullable=False),
        sa.Column("uploaded_by_id", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("(CURRENT_TIMESTAMP)"),
            nullable=False,
        ),
        sa.CheckConstraint("size_bytes > 0", name="ck_files_size_bytes_positive"),
        sa.ForeignKeyConstraint(["uploaded_by_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("storage_key"),
    )
    op.create_index(op.f("ix_files_uploaded_by_id"), "files", ["uploaded_by_id"], unique=False)

    op.create_table(
        "bill_files",
        sa.Column("bill_id", sa.Integer(), nullable=False),
        sa.Column("file_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["bill_id"], ["bills.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["file_id"], ["files.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("bill_id", "file_id"),
    )


def downgrade() -> None:
    # The association table references both parents, so it goes first.
    op.drop_table("bill_files")
    op.drop_index(op.f("ix_files_uploaded_by_id"), table_name="files")
    op.drop_table("files")
