"""Tenant resolution (see docs/multitenancy.md).

Resolution turns an incoming request into a :class:`TenantContext` (or ``None``
in single-tenant mode). The order is:

1. **Subdomain** (primary): ``acme.efinges.es`` -> slug ``acme``.
2. **Custom domain**: a host mapped to a tenant through ``custom_domain``.
3. **Header** (fallback): ``X-Tenant: acme`` for local development and tests.
4. **Default**: ``DEFAULT_TENANT_SLUG`` when nothing else resolves.

A request that resolves no tenant in multi-tenant mode is rejected with ``404``;
a tenant that exists but is disabled is rejected with ``403``. The resolved
context is later cross-checked against the authenticated user's token so a token
issued for one tenant cannot be used on another tenant's host.
"""

from __future__ import annotations

import enum
from dataclasses import dataclass

from fastapi import HTTPException, Request, status

from app.config import Settings
from app.tenants.models import is_valid_slug
from app.tenants.registry import TenantRecord, TenantRegistry


class ResolutionSource(enum.StrEnum):
    """How a request's tenant was resolved (useful for logs and debugging)."""

    SUBDOMAIN = "subdomain"
    CUSTOM_DOMAIN = "custom_domain"
    HEADER = "header"
    DEFAULT = "default"


@dataclass(frozen=True)
class TenantContext:
    """The tenant a request resolved to, plus how it was resolved."""

    slug: str
    name: str
    database_url: str
    custom_domain: str | None
    source: ResolutionSource

    @classmethod
    def from_record(cls, record: TenantRecord, source: ResolutionSource) -> TenantContext:
        """Build a context from a registry record and its resolution source."""
        return cls(
            slug=record.slug,
            name=record.name,
            database_url=record.database_url,
            custom_domain=record.custom_domain,
            source=source,
        )


def host_without_port(host: str) -> str:
    """Return ``host`` lowercased with any port and trailing dot removed.

    Handles ``acme.efinges.es:8000`` and ``acme.efinges.es.`` as well as the
    bracketed IPv6 form ``[::1]:8000``.
    """
    host = host.strip().lower()
    if host.startswith("["):
        # Bracketed IPv6 literal: keep everything up to the closing bracket.
        end = host.find("]")
        return host[1:end] if end != -1 else host
    return host.split(":", 1)[0].rstrip(".")


def extract_slug_from_host(host: str, base_domain: str) -> str | None:
    """Return the tenant slug encoded in ``host``, or ``None``.

    ``acme.efinges.es`` with base ``efinges.es`` yields ``acme``. The bare base
    domain, a host outside the base domain, and a multi-label subdomain all
    yield ``None`` so resolution can fall through to the header or default.
    """
    host = host_without_port(host)
    base = base_domain.strip().lower().rstrip(".")
    if not host or not base or host == base:
        return None
    suffix = f".{base}"
    if not host.endswith(suffix):
        return None
    prefix = host[: -len(suffix)]
    # Only a single label is a tenant slug; ``a.b.efinges.es`` is not.
    if not prefix or "." in prefix:
        return None
    return prefix


def _unknown_tenant() -> HTTPException:
    """Return the 404 used when no tenant can be resolved."""
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Unknown tenant",
    )


def _disabled_tenant() -> HTTPException:
    """Return the 403 used when a resolved tenant is disabled."""
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Tenant is disabled",
    )


def _lookup(
    registry: TenantRegistry,
    slug: str,
    source: ResolutionSource,
) -> TenantContext:
    """Look up ``slug`` and return its context, or raise 404/403."""
    record = registry.get(slug)
    if record is None:
        raise _unknown_tenant()
    if not record.is_active:
        raise _disabled_tenant()
    return TenantContext.from_record(record, source)


def resolve_tenant(
    request: Request,
    settings: Settings,
    registry: TenantRegistry,
) -> TenantContext | None:
    """Resolve the tenant for ``request``, or ``None`` in single-tenant mode.

    Raises ``404`` when no tenant resolves and ``403`` when the resolved tenant
    is disabled.
    """
    if not settings.is_multi_tenant:
        return None

    host = host_without_port(request.headers.get("host", ""))

    # 1. Subdomain of the base domain.
    slug = extract_slug_from_host(host, settings.tenant_base_domain)
    if slug:
        return _lookup(registry, slug, ResolutionSource.SUBDOMAIN)

    # 2. A custom domain mapped to a tenant.
    if host:
        record = registry.get_by_domain(host)
        if record is not None:
            if not record.is_active:
                raise _disabled_tenant()
            return TenantContext.from_record(record, ResolutionSource.CUSTOM_DOMAIN)

    # 3. The fallback header (local development and tests).
    header_slug = request.headers.get(settings.tenant_header_name, "").strip()
    if header_slug:
        if not is_valid_slug(header_slug):
            raise _unknown_tenant()
        return _lookup(registry, header_slug, ResolutionSource.HEADER)

    # 4. The configured default tenant.
    if settings.default_tenant_slug:
        return _lookup(registry, settings.default_tenant_slug, ResolutionSource.DEFAULT)

    raise _unknown_tenant()
