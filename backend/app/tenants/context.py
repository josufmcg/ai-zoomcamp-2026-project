"""Request-scoped tenant context (see docs/multitenancy.md).

A :class:`contextvars.ContextVar` carries the resolved tenant through the
request so telemetry emitted during handling (spans, metrics, and log records)
can be enriched with ``tenant.id`` and ``tenant.slug`` without threading the
tenant through every function signature.

The middleware sets the context variable in the async request context, so it is
visible to everything the request runs — including log records emitted by
endpoints — and is reset when the request finishes.
"""

from __future__ import annotations

from contextvars import ContextVar, Token

from app.tenants.resolution import TenantContext

# The tenant resolved for the request currently being handled, or ``None`` in
# single-tenant mode (and outside a request).
_current_tenant: ContextVar[TenantContext | None] = ContextVar(
    "efinges_current_tenant", default=None
)


def set_current_tenant(tenant: TenantContext | None) -> Token:
    """Set the current tenant, returning a token to restore the previous value."""
    return _current_tenant.set(tenant)


def reset_current_tenant(token: Token) -> None:
    """Restore the current tenant to the value it had before ``set``."""
    _current_tenant.reset(token)


def get_current_tenant() -> TenantContext | None:
    """Return the tenant resolved for the current request, if any."""
    return _current_tenant.get()


def tenant_attributes(tenant: TenantContext | None) -> dict[str, str]:
    """Return the OpenTelemetry attributes for ``tenant``.

    Returns an empty mapping when ``tenant`` is ``None`` (single-tenant mode),
    so callers can splat the result into an attribute dict unconditionally.
    """
    if tenant is None:
        return {}
    return {"tenant.id": tenant.slug, "tenant.slug": tenant.slug}
