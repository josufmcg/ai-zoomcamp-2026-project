"""Tests for tenant propagation into telemetry (see docs/multitenancy.md).

Covers the request-scoped tenant context variable and the middleware that
enriches spans, the request counter, and the log context with ``tenant.id`` /
``tenant.slug`` in multi-tenant mode (and leaves them untouched in single mode).
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.telemetry import RequestMetricsMiddleware, Telemetry
from app.tenants import ResolutionSource, TenantContext, TenantRegistry
from app.tenants.context import (
    get_current_tenant,
    reset_current_tenant,
    set_current_tenant,
    tenant_attributes,
)

SECRET = "test-secret-key-at-least-32-bytes-long"


# --- Context variable ------------------------------------------------------


def _context(slug: str = "acme") -> TenantContext:
    return TenantContext(
        slug=slug,
        name=slug.title(),
        database_url=f"postgresql+psycopg://host/{slug}",
        custom_domain=None,
        source=ResolutionSource.SUBDOMAIN,
    )


def test_context_defaults_to_none() -> None:
    assert get_current_tenant() is None


def test_context_set_and_reset() -> None:
    token = set_current_tenant(_context("acme"))
    try:
        assert get_current_tenant() is not None
        assert get_current_tenant().slug == "acme"
    finally:
        reset_current_tenant(token)
    assert get_current_tenant() is None


def test_tenant_attributes_for_a_tenant() -> None:
    assert tenant_attributes(_context("acme")) == {"tenant.id": "acme", "tenant.slug": "acme"}


def test_tenant_attributes_empty_without_a_tenant() -> None:
    assert tenant_attributes(None) == {}


# --- Middleware ------------------------------------------------------------


class _RecordingCounter:
    def __init__(self) -> None:
        self.calls: list[tuple[int, dict[str, object]]] = []

    def add(self, amount: int, attributes: dict[str, object] | None = None) -> None:
        self.calls.append((amount, attributes or {}))


class _RecordingSpan:
    def __init__(self) -> None:
        self.attributes: dict[str, object] = {}

    def set_attribute(self, key: str, value: object) -> None:
        self.attributes[key] = value


class _RecordingTracer:
    def __init__(self) -> None:
        self.spans: list[_RecordingSpan] = []

    def start_as_current_span(self, _name: str):
        span = _RecordingSpan()
        self.spans.append(span)

        class _SpanContext:
            def __enter__(self) -> _RecordingSpan:
                return span

            def __exit__(self, *_exc: object) -> None:
                return None

        return _SpanContext()


class _StubTelemetry:
    def __init__(self) -> None:
        self.request_counter = _RecordingCounter()
        self.tracer = _RecordingTracer()


def _multi_settings() -> Settings:
    return Settings(
        _env_file=None,
        tenant_mode="multi",
        tenant_base_domain="efinges.es",
        tenants="acme=postgresql+psycopg://host/acme",
        secret_key=SECRET,
    )


def _build_app(settings: Settings, stub: _StubTelemetry) -> FastAPI:
    registry = TenantRegistry.from_settings(settings)
    app = FastAPI()
    app.add_middleware(
        RequestMetricsMiddleware,
        telemetry=stub,
        settings=settings,
        registry=registry,
    )

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        # The context variable is visible inside the request handler.
        tenant = get_current_tenant()
        return {"tenant": tenant.slug if tenant else ""}

    return app


def test_middleware_adds_tenant_attributes_in_multi_mode() -> None:
    stub = _StubTelemetry()
    app = _build_app(_multi_settings(), stub)

    with TestClient(app) as client:
        response = client.get("/healthz", headers={"host": "acme.efinges.es"})

    assert response.status_code == 200
    assert response.json() == {"tenant": "acme"}
    assert stub.request_counter.calls == [
        (
            1,
            {
                "http.route": "/healthz",
                "http.response.status_code": 200,
                "tenant.id": "acme",
                "tenant.slug": "acme",
            },
        )
    ]
    assert stub.tracer.spans[0].attributes == {
        "tenant.id": "acme",
        "tenant.slug": "acme",
        "http.route": "/healthz",
        "http.response.status_code": 200,
    }


def test_middleware_omits_tenant_attributes_in_single_mode() -> None:
    stub = _StubTelemetry()
    app = _build_app(Settings(_env_file=None, secret_key=SECRET), stub)

    with TestClient(app) as client:
        response = client.get("/healthz")

    assert response.status_code == 200
    assert response.json() == {"tenant": ""}
    assert stub.request_counter.calls == [
        (1, {"http.route": "/healthz", "http.response.status_code": 200})
    ]
    assert stub.tracer.spans[0].attributes == {
        "http.route": "/healthz",
        "http.response.status_code": 200,
    }


def test_middleware_ignores_unresolvable_tenant() -> None:
    """A host with no tenant still produces a span, just without attributes."""
    stub = _StubTelemetry()
    app = _build_app(_multi_settings(), stub)

    with TestClient(app) as client:
        response = client.get("/healthz", headers={"host": "ghost.efinges.es"})

    assert response.status_code == 200
    assert stub.request_counter.calls == [
        (1, {"http.route": "/healthz", "http.response.status_code": 200})
    ]


def test_context_is_reset_after_the_request() -> None:
    stub = _StubTelemetry()
    app = _build_app(_multi_settings(), stub)

    with TestClient(app) as client:
        client.get("/healthz", headers={"host": "acme.efinges.es"})

    # Outside the request the context variable is back to its default.
    assert get_current_tenant() is None


# --- End-to-end through create_app -----------------------------------------


@pytest.fixture
def multi_app() -> Iterator[FastAPI]:
    settings = Settings(
        _env_file=None,
        tenant_mode="multi",
        tenant_base_domain="efinges.es",
        tenants="acme=sqlite:///:memory:",
        secret_key=SECRET,
    )
    app = create_app(settings)
    try:
        yield app
    finally:
        app.state.tenant_engines.dispose_all()
        app.state.db.dispose()


def test_create_app_wires_tenant_aware_middleware(multi_app: FastAPI) -> None:
    """The app's middleware resolves the tenant and exposes it to handlers."""
    assert isinstance(multi_app.state.telemetry, Telemetry)

    @multi_app.get("/whoami")
    def whoami() -> dict[str, str]:
        tenant = get_current_tenant()
        return {"tenant": tenant.slug if tenant else ""}

    with TestClient(multi_app) as client:
        response = client.get("/whoami", headers={"host": "acme.efinges.es"})

    assert response.status_code == 200
    assert response.json() == {"tenant": "acme"}
