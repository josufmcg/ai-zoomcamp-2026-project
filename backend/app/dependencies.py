"""FastAPI dependencies for authentication and role enforcement (task 6).

:func:`get_current_user` resolves the signed-in user from the ``Authorization:
Bearer <token>`` header. It returns 401 when the header is missing, the token
is invalid or expired, the token identifies no user, or the account is
deactivated.

:func:`require_role` builds a dependency that additionally enforces one of the
three roles, returning 403 when the signed-in user has an insufficient role.
Role checks always happen server-side; the frontend is never trusted to hide
access.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import Database
from app.models import User, UserRole
from app.security import JWT_ERRORS, decode_access_token
from app.storage import StorageBackend
from app.tenants import (
    TenantContext,
    TenantEngineCache,
    TenantRegistry,
    resolve_tenant,
)
from app.tenants.context import get_current_tenant

# ``tokenUrl`` points at the login endpoint so the Swagger UI can obtain a
# token. ``auto_error=True`` makes a missing header return 401 automatically.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/token")


def _invalid_credentials() -> HTTPException:
    """Return a fresh 401 so every failure looks identical to the caller.

    The same message is used for a bad password, an unknown account, an invalid
    token, and a deactivated user, so attackers cannot tell them apart.
    """
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_tenant_context(request: Request) -> TenantContext | None:
    """Resolve the request's tenant, or ``None`` in single-tenant mode.

    The telemetry middleware resolves the tenant first and stores it in a
    context variable; this dependency reuses that value so resolution happens
    once per request. When the middleware did not run (for example a bare app in
    a unit test) it falls back to resolving directly.

    Raises ``404`` when no tenant resolves and ``403`` when the resolved tenant
    is disabled (see ``docs/multitenancy.md``).
    """
    cached = get_current_tenant()
    if cached is not None:
        return cached
    settings: Settings = request.app.state.settings
    registry: TenantRegistry = request.app.state.tenant_registry
    return resolve_tenant(request, settings, registry)


# Convenient annotated dependency for endpoints that need the tenant context.
CurrentTenant = Annotated[TenantContext | None, Depends(get_tenant_context)]


def get_db(request: Request, tenant: CurrentTenant) -> Iterator[Session]:
    """Yield a request-scoped database session, closing it afterwards.

    In multi-tenant mode the session is bound to the resolved tenant's engine
    (created lazily and cached per slug); in single-tenant mode it uses the
    process-wide engine from ``DATABASE_URL``, exactly as before.
    """
    if tenant is not None:
        cache: TenantEngineCache = request.app.state.tenant_engines
        engine = cache.get(tenant.slug, tenant.database_url)
        session = Session(bind=engine, autoflush=False, expire_on_commit=False)
    else:
        database: Database = request.app.state.db
        session = database.session()
    try:
        yield session
    finally:
        session.close()


def get_current_user(
    request: Request,
    token: Annotated[str, Depends(oauth2_scheme)],
    session: Annotated[Session, Depends(get_db)],
    tenant: CurrentTenant,
) -> User:
    """Resolve and return the signed-in user, or raise 401.

    In multi-tenant mode the token's ``tenant`` claim must match the tenant the
    request resolved to, so a token issued for one tenant cannot be replayed on
    another tenant's host. A mismatch is rejected with ``403``.
    """
    settings: Settings = request.app.state.settings
    try:
        claims = decode_access_token(
            token,
            secret_key=settings.secret_key,
            algorithm=settings.jwt_algorithm,
        )
    except JWT_ERRORS as exc:
        raise _invalid_credentials() from exc

    subject = claims.get("sub")
    if subject is None:
        raise _invalid_credentials()

    try:
        user_id = int(subject)
    except (TypeError, ValueError) as exc:
        raise _invalid_credentials() from exc

    # Cross-check the token's tenant against the resolved tenant. Only enforced
    # when both are present, so single-tenant tokens (no claim) keep working.
    token_tenant = claims.get("tenant")
    if tenant is not None and token_tenant is not None and token_tenant != tenant.slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Token does not belong to this tenant",
        )

    user = session.get(User, user_id)
    if user is None or not user.is_active:
        raise _invalid_credentials()
    return user


# Convenient annotated dependency for endpoints that only need the current user.
CurrentUser = Annotated[User, Depends(get_current_user)]


def get_storage(request: Request) -> StorageBackend:
    """Return the application's object-store client.

    The client is built once by the application factory and stored on
    ``app.state``, so every request shares it (and, for S3, its bucket
    readiness check) instead of constructing a new one per call.
    """
    return request.app.state.storage


# Convenient annotated dependency for endpoints that store or read files.
CurrentStorage = Annotated[StorageBackend, Depends(get_storage)]


def require_role(*roles: UserRole) -> Callable[[CurrentUser], User]:
    """Return a dependency that allows only the given roles.

    A user whose role is not listed receives 403 Forbidden. Authentication
    failures (missing or invalid token) surface first as 401.
    """
    allowed = frozenset(roles)

    def dependency(user: CurrentUser) -> User:
        if user.role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role",
            )
        return user

    return dependency
