"""Stored file metadata and the bill attachment relation.

Uploaded files live in an S3-compatible object store; this table holds only the
metadata needed to find, describe, and authorize them. The table is deliberately
generic: :data:`bill_files` is the first association, and another entity can add
its own association table later and reuse the same rows, the same object keys,
and the same access helpers without a schema rewrite.

The object key is unique, so one row maps to exactly one object. The original
filename is kept for display only and is never used as a path segment (see
:func:`app.storage.base.build_storage_key`), so a crafted name cannot escape the
tenant prefix.
"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    String,
    Table,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    # Imported for the string relationship annotations only; importing these at
    # runtime would create an import cycle between the model modules.
    from app.models.billing import Bill
    from app.models.identity import User


# Many-to-many between bills and files. A bill can carry several attachments
# (an invoice, a receipt, a photo) and, because the file table is generic, the
# same file row could in principle be attached to more than one record. The
# composite primary key makes a duplicate attachment impossible.
bill_files = Table(
    "bill_files",
    Base.metadata,
    Column(
        "bill_id",
        ForeignKey("bills.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "file_id",
        ForeignKey("files.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class StoredFile(Base):
    """Metadata for one object in the file store (bill attachments).

    ``size_bytes`` is the number of bytes actually stored, and
    ``checksum_sha256`` is the digest of those bytes: together they let a
    download be verified and a corrupted object be detected. Neither is used to
    deduplicate uploads — two identical uploads are two rows and two objects.
    """

    __tablename__ = "files"
    __table_args__ = (
        # A zero-byte file is never a useful attachment and would make the
        # checksum meaningless, so the database rejects it outright.
        CheckConstraint("size_bytes > 0", name="ck_files_size_bytes_positive"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # The object key in the store. Unique, so one row is exactly one object.
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False, unique=True)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    checksum_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    uploaded_by_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    uploader: Mapped[User] = relationship()
    bills: Mapped[list[Bill]] = relationship(
        secondary=bill_files,
        back_populates="files",
    )

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return (
            f"StoredFile(id={self.id!r}, filename={self.original_filename!r}, "
            f"size_bytes={self.size_bytes!r})"
        )
