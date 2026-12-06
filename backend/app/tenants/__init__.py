"""Multi-tenancy support (see docs/multitenancy.md).

This package holds the pieces that let one application instance serve many
tenants, each backed by its own database:

* :mod:`app.tenants.base` - the control-plane declarative base.
* :mod:`app.tenants.models` - the :class:`Tenant` registry model.
* :mod:`app.tenants.registry` - resolve a slug or host to a tenant record.

Tenant *resolution* (host/header parsing) and the per-tenant *engine cache*
live in later modules and build on the registry defined here.
"""

from __future__ import annotations

from app.tenants.base import ControlBase
from app.tenants.engine_cache import TenantEngineCache
from app.tenants.models import (
    SLUG_PATTERN,
    Tenant,
    TenantStatus,
    database_name_for_slug,
    is_valid_slug,
)
from app.tenants.registry import TenantRecord, TenantRegistry
from app.tenants.resolution import (
    ResolutionSource,
    TenantContext,
    extract_slug_from_host,
    host_without_port,
    resolve_tenant,
)

__all__ = [
    "SLUG_PATTERN",
    "ControlBase",
    "ResolutionSource",
    "Tenant",
    "TenantContext",
    "TenantEngineCache",
    "TenantRecord",
    "TenantRegistry",
    "TenantStatus",
    "database_name_for_slug",
    "extract_slug_from_host",
    "host_without_port",
    "is_valid_slug",
    "resolve_tenant",
]
