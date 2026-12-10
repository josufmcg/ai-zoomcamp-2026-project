"""File attachment endpoints (bill attachments).

Managers attach supporting documents (an invoice PDF, a photo of a receipt) to
a bill; everyone who can read the bill can list and download them. The bytes
live in an S3-compatible object store and the metadata lives in the ``files``
table; this router is the only place the two are joined.

Two properties matter and are enforced here rather than trusted to the client:

* **The 30 MB limit is enforced while reading**, not from a ``Content-Length``
  header, so a lying or absent header cannot get a larger body through.
* **Uploads are atomic.** Every file in a request is validated and spooled to
  disk first; if any one is too large or of an unsupported type the whole
  request fails and nothing is stored. Only then are objects written and rows
  committed, and a storage failure rolls back the objects already written, so
  no orphan object or half-attached bill is left behind.

The declared ``Content-Type`` is checked against the allowlist *and* the leading
bytes are checked against the format, so a renamed executable cannot pose as a
PDF. The stored content type is the sniffed one, never the client's claim.
"""

from __future__ import annotations

import contextlib
import hashlib
import tempfile
from collections.abc import Iterator
from typing import Annotated, BinaryIO
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import access
from app.config import Settings
from app.dependencies import CurrentStorage, CurrentUser, get_db, require_role
from app.models import Bill, StoredFile, User, UserRole
from app.schemas import FileRead
from app.storage import StorageError, build_storage_key

router = APIRouter(tags=["files"])

ManagerUser = Annotated[User, Depends(require_role(UserRole.MANAGER, UserRole.ADMINISTRATOR))]

# Read the upload in bounded chunks so a large body is never held in memory.
_CHUNK_SIZE = 1024 * 1024

# The leading bytes of each accepted format, used to confirm the declared
# content type. A file whose bytes match none of these is rejected even when
# its declared type is on the allowlist.
_MAGIC_PREFIXES: dict[str, tuple[bytes, ...]] = {
    "application/pdf": (b"%PDF",),
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/webp": (b"RIFF",),
}


def _load_bill(session: Session, bill_id: int) -> Bill:
    """Return one bill by id, with its unit and files loaded, or raise 404."""
    bill = session.scalars(
        select(Bill)
        .where(Bill.id == bill_id)
        .options(selectinload(Bill.unit), selectinload(Bill.files))
    ).one_or_none()
    if bill is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bill not found")
    return bill


def _load_file(session: Session, file_id: int) -> StoredFile:
    """Return one stored file by id, with its bills and their units loaded."""
    stored = session.scalars(
        select(StoredFile)
        .where(StoredFile.id == file_id)
        .options(selectinload(StoredFile.bills).selectinload(Bill.unit))
    ).one_or_none()
    if stored is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    return stored


def _sniff_content_type(declared: str, head: bytes) -> str | None:
    """Return the content type to store, or ``None`` when the bytes do not match.

    ``declared`` is the client's claim, already checked against the allowlist.
    The leading bytes must match that format, so a renamed file is rejected
    rather than stored under a type it does not have.
    """
    prefixes = _MAGIC_PREFIXES.get(declared)
    if prefixes is None:
        return None
    if declared == "image/webp":
        # WebP is a RIFF container: "RIFF" then a 4-byte size then "WEBP".
        if len(head) < 12 or head[:4] != b"RIFF" or head[8:12] != b"WEBP":
            return None
        return declared
    if any(head.startswith(prefix) for prefix in prefixes):
        return declared
    return None


def _spool_upload(upload: UploadFile, *, max_bytes: int) -> tuple[BinaryIO, int, str]:
    """Read ``upload`` into a temporary file, enforcing ``max_bytes``.

    Returns the open temporary file (positioned at the start), the number of
    bytes read, and the SHA-256 checksum. Raises 413 when the body exceeds the
    limit, so the caller can fail the whole request before storing anything.
    """
    digest = hashlib.sha256()
    size = 0
    # ``SpooledTemporaryFile`` keeps small uploads in memory and rolls larger
    # ones over to disk, so a 30 MB body never has to fit in RAM.
    spool = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)  # noqa: SIM115
    while True:
        chunk = upload.file.read(_CHUNK_SIZE)
        if not chunk:
            break
        size += len(chunk)
        if size > max_bytes:
            spool.close()
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"File exceeds the {max_bytes} byte limit",
            )
        digest.update(chunk)
        spool.write(chunk)
    spool.seek(0)
    return spool, size, digest.hexdigest()


@router.post(
    "/bills/{bill_id}/files",
    response_model=list[FileRead],
    status_code=status.HTTP_201_CREATED,
)
def upload_bill_files(
    bill_id: int,
    request: Request,
    manager: ManagerUser,
    session: Annotated[Session, Depends(get_db)],
    storage: CurrentStorage,
    files: Annotated[list[UploadFile], File(description="One or more files to attach")],
) -> list[FileRead]:
    """Attach one or more files to a bill the caller manages.

    Every file is validated and spooled before anything is stored, so a request
    that contains an oversized or unsupported file stores nothing at all.
    """
    settings: Settings = request.app.state.settings
    bill = _load_bill(session, bill_id)
    if not access.can_write_unit(session, manager, bill.unit):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient role")
    if not files:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="At least one file is required",
        )

    allowed = settings.allowed_content_types
    prepared: list[tuple[BinaryIO, int, str, str, str]] = []
    try:
        for upload in files:
            declared = (upload.content_type or "").split(";")[0].strip().lower()
            if declared not in allowed:
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail=f"Unsupported content type: {declared or 'unknown'}",
                )
            spool, size, checksum = _spool_upload(upload, max_bytes=settings.file_max_size_bytes)
            head = spool.read(16)
            spool.seek(0)
            stored_type = _sniff_content_type(declared, head)
            if stored_type is None:
                spool.close()
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail="File content does not match its declared type",
                )
            prepared.append((spool, size, checksum, stored_type, upload.filename or "attachment"))

        written: list[str] = []
        rows: list[StoredFile] = []
        try:
            for spool, size, checksum, stored_type, filename in prepared:
                key = build_storage_key(_tenant_slug(), bill.id, filename)
                storage.put(key, spool, content_type=stored_type)
                written.append(key)
                rows.append(
                    StoredFile(
                        storage_key=key,
                        original_filename=filename[:255],
                        content_type=stored_type,
                        size_bytes=size,
                        checksum_sha256=checksum,
                        uploaded_by_id=manager.id,
                    )
                )
        except StorageError as exc:
            for key in written:
                # Best-effort cleanup: the request is already failing, so a
                # second failure here must not mask the original error.
                with contextlib.suppress(StorageError):
                    storage.delete(key)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="File storage is unavailable",
            ) from exc

        bill.files.extend(rows)
        session.add_all(rows)
        session.commit()
        for row in rows:
            session.refresh(row)
        return [FileRead.from_file(row) for row in rows]
    finally:
        for spool, *_ in prepared:
            spool.close()


@router.get("/bills/{bill_id}/files", response_model=list[FileRead])
def list_bill_files(
    bill_id: int,
    user: CurrentUser,
    session: Annotated[Session, Depends(get_db)],
) -> list[FileRead]:
    """List the attachments of a bill the caller may read."""
    bill = _load_bill(session, bill_id)
    if not access.can_read_unit(session, user, bill.unit):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bill not found")
    return [FileRead.from_file(row) for row in bill.files]


@router.get("/files/{file_id}")
def download_file(
    file_id: int,
    user: CurrentUser,
    session: Annotated[Session, Depends(get_db)],
    storage: CurrentStorage,
) -> StreamingResponse:
    """Stream a stored file back as a download.

    The object is streamed rather than buffered, so a large attachment does not
    have to fit in memory. The filename is sanitized before it goes into the
    ``Content-Disposition`` header, so a crafted name cannot inject a header.
    """
    stored = _load_file(session, file_id)
    if not access.can_read_file(session, user, stored):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    try:
        body = storage.open(stored.storage_key)
    except StorageError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="File storage is unavailable",
        ) from exc

    return StreamingResponse(
        _iter_stream(body),
        media_type=stored.content_type,
        headers={
            "Content-Disposition": _content_disposition(stored.original_filename),
            "Content-Length": str(stored.size_bytes),
        },
    )


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    file_id: int,
    manager: ManagerUser,
    session: Annotated[Session, Depends(get_db)],
    storage: CurrentStorage,
) -> None:
    """Remove a file: the row and the object are both deleted.

    The row is removed first and committed, then the object is deleted. If the
    object delete fails the row is already gone, which is the safer order: a
    stray object is invisible to the API, whereas a row pointing at a missing
    object would break every download.
    """
    stored = _load_file(session, file_id)
    if not access.can_delete_file(session, manager, stored):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    key = stored.storage_key
    session.delete(stored)
    session.commit()
    # The row is already gone, so a failure here leaves an invisible stray
    # object rather than a row pointing at a missing one.
    with contextlib.suppress(StorageError):
        storage.delete(key)


def _iter_stream(body: BinaryIO) -> Iterator[bytes]:
    """Yield ``body`` in chunks, closing it when the response finishes."""
    try:
        while True:
            chunk = body.read(_CHUNK_SIZE)
            if not chunk:
                break
            yield chunk
    finally:
        body.close()


def _safe_filename(filename: str) -> str:
    """Return a filename safe for a ``Content-Disposition`` header.

    Quotes, backslashes, and control characters (including CR/LF, which would
    allow header injection) are replaced, and the result is truncated.
    """
    cleaned = "".join(
        character if character.isprintable() and character not in '"\\' else "_"
        for character in filename
    )
    return cleaned[:255] or "attachment"


def _content_disposition(filename: str) -> str:
    """Build a ``Content-Disposition`` value that survives non-ASCII names.

    HTTP header values are latin-1, so a name with characters outside that
    range (``factura año.pdf``, ``日本語.pdf``) cannot go into a plain
    ``filename=`` parameter without raising ``UnicodeEncodeError``. RFC 6266
    solves this with ``filename*`` (RFC 5987 percent-encoded UTF-8) plus an
    ASCII-only ``filename`` fallback for clients that ignore the extended form.
    """
    safe = _safe_filename(filename)
    fallback = safe.encode("ascii", "replace").decode("ascii").replace("?", "_")
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(safe, safe='')}"


def _tenant_slug() -> str | None:
    """Return the current request's tenant slug, or ``None`` in single-tenant mode."""
    from app.tenants.context import get_current_tenant

    tenant = get_current_tenant()
    return tenant.slug if tenant is not None else None
