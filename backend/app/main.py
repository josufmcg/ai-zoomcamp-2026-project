"""EFINGES backend application factory.

The application is built by :func:`create_app`, which keeps the app
configurable for tests and for the different deployment environments.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import Settings, get_settings
from app.database import Database
from app.routers import (
    assignments,
    auth,
    bills,
    files,
    governance,
    incidences,
    property,
    users,
)
from app.storage import build_storage
from app.telemetry import RequestMetricsMiddleware, Telemetry
from app.tenants import TenantEngineCache, TenantRegistry


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and return a configured FastAPI application."""
    settings = settings or get_settings()
    telemetry = Telemetry(settings)
    database = Database(settings.database_url)
    # One object-store client for the whole application (bill attachments).
    storage = build_storage(settings)

    # The tenant registry resolves a request's tenant to its database. When a
    # control database is configured it is the source of truth; otherwise the
    # static TENANTS list is used (see docs/multitenancy.md).
    control_database = (
        Database(settings.control_database_url) if settings.control_database_url else None
    )
    tenant_registry = (
        TenantRegistry.from_control_database(control_database)
        if control_database is not None
        else TenantRegistry.from_settings(settings)
    )
    # One lazily-created, bounded engine per tenant, disposed on shutdown.
    tenant_engines = TenantEngineCache(
        pool_size=settings.tenant_pool_size,
        max_overflow=settings.tenant_max_overflow,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Emit a startup log record, then flush and stop the providers on
        # shutdown.
        telemetry.log_startup()
        yield
        telemetry.shutdown()
        database.dispose()
        tenant_engines.dispose_all()
        if control_database is not None:
            control_database.dispose()

    app = FastAPI(title="EFINGES API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.telemetry = telemetry
    app.state.db = database
    app.state.storage = storage
    app.state.control_db = control_database
    app.state.tenant_registry = tenant_registry
    app.state.tenant_engines = tenant_engines

    # Count every request by matched route and response status code, and (in
    # multi-tenant mode) enrich the span, counter, and log context with the
    # resolved tenant.
    app.add_middleware(
        RequestMetricsMiddleware,
        telemetry=telemetry,
        settings=settings,
        registry=tenant_registry,
    )

    # Allow the browser SPA to call the API (backlog task 14). The SPA runs on
    # a different origin than the API, so without this the browser blocks every
    # cross-origin response even though the request reached the server.
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        """Liveness probe used by Docker health checks and smoke tests."""
        return {"status": "ok"}

    # Authentication and user endpoints (backlog task 6).
    app.include_router(auth.router)

    # Resident and unit assignment endpoints (backlog task 7).
    app.include_router(assignments.router)

    # Property tree, tags, and manager assignments (backlog task 8).
    # Order matters: the fixed /manager-assignments path must be registered
    # before any dynamic /{resource}/{id} route from later routers.
    app.include_router(property.router)

    # Administrator user management (backlog task 9).
    app.include_router(users.router)

    # Manual bills (backlog task 10).
    app.include_router(bills.router)

    # Bill attachments (files in the object store).
    app.include_router(files.router)

    # Incidences and comment threads (backlog task 11).
    app.include_router(incidences.router)

    # Initiatives and per-unit voting (backlog task 12).
    app.include_router(governance.router)

    return app


# Module-level instance for `uv run uvicorn app.main:app` and ASGI servers.
app = create_app()
