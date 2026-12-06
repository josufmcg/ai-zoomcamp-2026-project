"""Tests for tenant resolution (see docs/multitenancy.md).

Covers the pure host helpers, the resolution order (subdomain -> custom domain
-> header -> default), the 404/403 failure modes, and the token/tenant
cross-check enforced by ``get_current_user``.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import Base
from app.main import create_app
from app.models import User, UserRole
from app.security import create_access_token
from app.tenants import (
    ControlBase,
    ResolutionSource,
    Tenant,
    TenantRegistry,
    TenantStatus,
    extract_slug_from_host,
    host_without_port,
    resolve_tenant,
)

SECRET = "test-secret-key-at-least-32-bytes-long"


# --- Pure host helpers -----------------------------------------------------


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("acme.efinges.es", "acme"),
        ("ACME.EFINGES.ES", "acme"),
        ("acme.efinges.es:8000", "acme"),
        ("acme.efinges.es.", "acme"),
    ],
)
def test_extract_slug_from_host(host: str, expected: str) -> None:
    assert extract_slug_from_host(host, "efinges.es") == expected


@pytest.mark.parametrize(
    "host",
    [
        "efinges.es",  # bare base domain
        "other.example.com",  # outside the base domain
        "a.b.efinges.es",  # multi-label subdomain
        "localhost",
        "",
    ],
)
def test_extract_slug_returns_none(host: str) -> None:
    assert extract_slug_from_host(host, "efinges.es") is None


def test_host_without_port_strips_port_and_trailing_dot() -> None:
    assert host_without_port("Acme.Efinges.es:8000") == "acme.efinges.es"
    assert host_without_port("acme.efinges.es.") == "acme.efinges.es"
    assert host_without_port("[::1]:8000") == "::1"


# --- resolve_tenant --------------------------------------------------------


class _FakeRequest:
    """Minimal stand-in exposing only ``headers`` for resolve_tenant."""

    def __init__(self, headers: dict[str, str]) -> None:
        self.headers = headers


def _multi_settings(**overrides: object) -> Settings:
    base: dict[str, object] = {
        "tenant_mode": "multi",
        "tenant_base_domain": "efinges.es",
        "tenants": "acme=postgresql+psycopg://host/acme,beta=postgresql+psycopg://host/beta",
    }
    base.update(overrides)
    return Settings(_env_file=None, **base)


def test_single_mode_resolves_no_tenant() -> None:
    settings = Settings(_env_file=None)
    registry = TenantRegistry(static_tenants={"acme": "postgresql+psycopg://host/acme"})

    assert resolve_tenant(_FakeRequest({"host": "acme.efinges.es"}), settings, registry) is None


def test_subdomain_resolution() -> None:
    settings = _multi_settings()
    registry = TenantRegistry.from_settings(settings)

    context = resolve_tenant(_FakeRequest({"host": "acme.efinges.es"}), settings, registry)

    assert context is not None
    assert context.slug == "acme"
    assert context.source is ResolutionSource.SUBDOMAIN


def test_header_fallback_resolution() -> None:
    settings = _multi_settings()
    registry = TenantRegistry.from_settings(settings)

    context = resolve_tenant(
        _FakeRequest({"host": "localhost:8000", "X-Tenant": "beta"}), settings, registry
    )

    assert context is not None
    assert context.slug == "beta"
    assert context.source is ResolutionSource.HEADER


def test_default_tenant_resolution() -> None:
    settings = _multi_settings(default_tenant_slug="acme")
    registry = TenantRegistry.from_settings(settings)

    context = resolve_tenant(_FakeRequest({"host": "localhost"}), settings, registry)

    assert context is not None
    assert context.slug == "acme"
    assert context.source is ResolutionSource.DEFAULT


def test_unknown_tenant_raises_404() -> None:
    settings = _multi_settings()
    registry = TenantRegistry.from_settings(settings)

    with pytest.raises(Exception) as excinfo:
        resolve_tenant(_FakeRequest({"host": "ghost.efinges.es"}), settings, registry)

    assert getattr(excinfo.value, "status_code", None) == 404


def test_no_tenant_and_no_default_raises_404() -> None:
    settings = _multi_settings()
    registry = TenantRegistry.from_settings(settings)

    with pytest.raises(Exception) as excinfo:
        resolve_tenant(_FakeRequest({"host": "localhost"}), settings, registry)

    assert getattr(excinfo.value, "status_code", None) == 404


def test_invalid_header_slug_raises_404() -> None:
    settings = _multi_settings()
    registry = TenantRegistry.from_settings(settings)

    with pytest.raises(Exception) as excinfo:
        resolve_tenant(
            _FakeRequest({"host": "localhost", "X-Tenant": "Not A Slug"}), settings, registry
        )

    assert getattr(excinfo.value, "status_code", None) == 404


def test_disabled_tenant_raises_403() -> None:
    settings = _multi_settings()
    engine = create_engine(
        "sqlite:///:memory:",
        future=True,
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    ControlBase.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, class_=Session)
    with factory() as session:
        session.add(
            Tenant(
                slug="acme",
                name="Acme",
                database_url="postgresql+psycopg://host/acme",
                status=TenantStatus.DISABLED,
            )
        )
        session.commit()
    registry = TenantRegistry(session_factory=factory)

    try:
        with pytest.raises(Exception) as excinfo:
            resolve_tenant(_FakeRequest({"host": "acme.efinges.es"}), settings, registry)
        assert getattr(excinfo.value, "status_code", None) == 403
    finally:
        engine.dispose()


def test_custom_domain_resolution() -> None:
    settings = _multi_settings()
    engine = create_engine(
        "sqlite:///:memory:",
        future=True,
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    ControlBase.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, class_=Session)
    with factory() as session:
        session.add(
            Tenant(
                slug="acme",
                name="Acme",
                database_url="postgresql+psycopg://host/acme",
                status=TenantStatus.ACTIVE,
                custom_domain="comunidades-acme.es",
            )
        )
        session.commit()
    registry = TenantRegistry(session_factory=factory)

    try:
        context = resolve_tenant(_FakeRequest({"host": "comunidades-acme.es"}), settings, registry)
        assert context is not None
        assert context.slug == "acme"
        assert context.source is ResolutionSource.CUSTOM_DOMAIN
    finally:
        engine.dispose()


# --- Token / tenant cross-check --------------------------------------------


@pytest.fixture
def multi_app() -> Iterator[FastAPI]:
    """A multi-tenant app with two static tenants, each with its own database."""
    settings = Settings(
        _env_file=None,
        tenant_mode="multi",
        tenant_base_domain="efinges.es",
        tenants="acme=sqlite:///:memory:,beta=sqlite:///:memory:",
        secret_key=SECRET,
    )
    app = create_app(settings)
    # Create the schema in each tenant database (get_db reads from these, not
    # from app.state.db, in multi-tenant mode).
    for slug, url in settings.static_tenants.items():
        Base.metadata.create_all(app.state.tenant_engines.get(slug, url))
    try:
        yield app
    finally:
        app.state.tenant_engines.dispose_all()
        app.state.db.dispose()


def _seed_user(app: FastAPI, email: str, *, tenant: str = "acme") -> User:
    """Insert a user into ``tenant``'s database and return it."""
    from app.security import hash_password

    url = app.state.settings.static_tenants[tenant]
    engine = app.state.tenant_engines.get(tenant, url)
    with Session(bind=engine) as session:
        user = User(
            email=email,
            hashed_password=hash_password("correct horse battery staple"),
            role=UserRole.RESIDENT,
        )
        session.add(user)
        session.commit()
        session.refresh(user)
        session.expunge(user)
    return user


def test_token_carries_the_resolved_tenant(multi_app: FastAPI) -> None:
    _seed_user(multi_app, "resident@efinges.test")

    with TestClient(multi_app) as client:
        response = client.post(
            "/auth/token",
            data={"username": "resident@efinges.test", "password": "correct horse battery staple"},
            headers={"host": "acme.efinges.es"},
        )

    assert response.status_code == 200
    from app.security import decode_access_token

    claims = decode_access_token(response.json()["access_token"], secret_key=SECRET)
    assert claims["tenant"] == "acme"


def test_token_from_one_tenant_is_rejected_on_another(multi_app: FastAPI) -> None:
    user = _seed_user(multi_app, "resident@efinges.test")
    # A token minted for tenant "acme".
    token = create_access_token(user_id=user.id, role="resident", secret_key=SECRET, tenant="acme")

    with TestClient(multi_app) as client:
        response = client.get(
            "/auth/me",
            headers={"Authorization": f"Bearer {token}", "host": "beta.efinges.es"},
        )

    assert response.status_code == 403
    assert response.json()["detail"] == "Token does not belong to this tenant"


def test_token_matching_the_tenant_is_accepted(multi_app: FastAPI) -> None:
    user = _seed_user(multi_app, "resident@efinges.test")
    token = create_access_token(user_id=user.id, role="resident", secret_key=SECRET, tenant="acme")

    with TestClient(multi_app) as client:
        response = client.get(
            "/auth/me",
            headers={"Authorization": f"Bearer {token}", "host": "acme.efinges.es"},
        )

    assert response.status_code == 200
    assert response.json()["email"] == "resident@efinges.test"


def test_unknown_tenant_host_returns_404(multi_app: FastAPI) -> None:
    # ``/healthz`` is deliberately tenant-agnostic (container health checks use
    # the container hostname), so the 404 is asserted on a tenant-aware route.
    # ``/auth/token`` resolves the tenant without requiring a token first.
    with TestClient(multi_app) as client:
        response = client.post(
            "/auth/token",
            data={"username": "resident@efinges.test", "password": "x"},
            headers={"host": "ghost.efinges.es"},
        )

    assert response.status_code == 404


def test_healthz_stays_reachable_without_a_tenant(multi_app: FastAPI) -> None:
    with TestClient(multi_app) as client:
        response = client.get("/healthz", headers={"host": "ghost.efinges.es"})

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
