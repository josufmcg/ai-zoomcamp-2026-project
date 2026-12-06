"""Tests for the per-tenant engine cache and tenant-aware ``get_db``.

Covers the cache's lazy creation, per-slug isolation, and disposal, plus the
end-to-end behavior of ``get_db``: in multi-tenant mode a request reads from its
tenant's database, and in single-tenant mode nothing changes.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.config import Settings
from app.database import Base
from app.main import create_app
from app.models import User, UserRole
from app.security import hash_password
from app.tenants import TenantEngineCache

SECRET = "test-secret-key-at-least-32-bytes-long"


# --- TenantEngineCache unit tests ------------------------------------------


def test_cache_creates_and_reuses_an_engine(tmp_path: Path) -> None:
    cache = TenantEngineCache()
    url = f"sqlite:///{tmp_path / 'acme.db'}"

    first = cache.get("acme", url)
    second = cache.get("acme", url)

    assert first is second
    assert "acme" in cache
    assert len(cache) == 1
    cache.dispose_all()


def test_cache_isolates_engines_per_slug(tmp_path: Path) -> None:
    cache = TenantEngineCache()

    acme = cache.get("acme", f"sqlite:///{tmp_path / 'acme.db'}")
    beta = cache.get("beta", f"sqlite:///{tmp_path / 'beta.db'}")

    assert acme is not beta
    assert cache.slugs == ["acme", "beta"]
    cache.dispose_all()


def test_cache_dispose_removes_one_engine(tmp_path: Path) -> None:
    cache = TenantEngineCache()
    cache.get("acme", f"sqlite:///{tmp_path / 'acme.db'}")
    cache.get("beta", f"sqlite:///{tmp_path / 'beta.db'}")

    cache.dispose("acme")

    assert "acme" not in cache
    assert "beta" in cache
    assert cache.slugs == ["beta"]
    cache.dispose_all()


def test_cache_dispose_all_clears_everything(tmp_path: Path) -> None:
    cache = TenantEngineCache()
    cache.get("acme", f"sqlite:///{tmp_path / 'acme.db'}")
    cache.get("beta", f"sqlite:///{tmp_path / 'beta.db'}")

    cache.dispose_all()

    assert len(cache) == 0
    assert cache.slugs == []


def test_cache_dispose_unknown_slug_is_a_noop() -> None:
    cache = TenantEngineCache()

    cache.dispose("missing")  # must not raise

    assert len(cache) == 0


# --- get_db integration ----------------------------------------------------


def _seed_user(engine, email: str) -> None:
    """Insert a user directly into the database behind ``engine``."""
    from sqlalchemy.orm import Session

    with Session(bind=engine) as session:
        session.add(
            User(
                email=email,
                hashed_password=hash_password("correct horse battery staple"),
                role=UserRole.RESIDENT,
            )
        )
        session.commit()


@pytest.fixture
def multi_app(tmp_path: Path) -> Iterator[FastAPI]:
    """A multi-tenant app with two tenants backed by separate SQLite files."""
    acme_url = f"sqlite:///{tmp_path / 'acme.db'}"
    beta_url = f"sqlite:///{tmp_path / 'beta.db'}"
    settings = Settings(
        _env_file=None,
        tenant_mode="multi",
        tenant_base_domain="efinges.es",
        tenants=f"acme={acme_url},beta={beta_url}",
        secret_key=SECRET,
    )
    app = create_app(settings)

    # Create the schema in each tenant database and seed one distinct user.
    acme_engine = app.state.tenant_engines.get("acme", acme_url)
    beta_engine = app.state.tenant_engines.get("beta", beta_url)
    Base.metadata.create_all(acme_engine)
    Base.metadata.create_all(beta_engine)
    _seed_user(acme_engine, "acme-resident@efinges.test")
    _seed_user(beta_engine, "beta-resident@efinges.test")

    try:
        yield app
    finally:
        app.state.tenant_engines.dispose_all()


def test_request_reads_from_its_tenant_database(multi_app: FastAPI) -> None:
    with TestClient(multi_app) as client:
        acme = client.post(
            "/auth/token",
            data={
                "username": "acme-resident@efinges.test",
                "password": "correct horse battery staple",
            },
            headers={"host": "acme.efinges.es"},
        )
        beta = client.post(
            "/auth/token",
            data={
                "username": "beta-resident@efinges.test",
                "password": "correct horse battery staple",
            },
            headers={"host": "beta.efinges.es"},
        )

    assert acme.status_code == 200
    assert beta.status_code == 200


def test_a_user_from_one_tenant_is_unknown_in_another(multi_app: FastAPI) -> None:
    # The acme user does not exist in beta's database, so login fails there.
    with TestClient(multi_app) as client:
        response = client.post(
            "/auth/token",
            data={
                "username": "acme-resident@efinges.test",
                "password": "correct horse battery staple",
            },
            headers={"host": "beta.efinges.es"},
        )

    assert response.status_code == 401


def test_engines_are_cached_per_tenant(multi_app: FastAPI) -> None:
    with TestClient(multi_app) as client:
        client.post(
            "/auth/token",
            data={
                "username": "acme-resident@efinges.test",
                "password": "correct horse battery staple",
            },
            headers={"host": "acme.efinges.es"},
        )
        # Assert while the app is running: the lifespan disposes the cache on
        # shutdown, so the engines are only present during the request cycle.
        assert set(multi_app.state.tenant_engines.slugs) == {"acme", "beta"}


def test_engines_are_disposed_on_shutdown(multi_app: FastAPI) -> None:
    with TestClient(multi_app) as client:
        client.post(
            "/auth/token",
            data={
                "username": "acme-resident@efinges.test",
                "password": "correct horse battery staple",
            },
            headers={"host": "acme.efinges.es"},
        )

    # The lifespan shutdown disposed every cached engine.
    assert len(multi_app.state.tenant_engines) == 0


def test_single_tenant_mode_uses_the_process_engine() -> None:
    """With multi-tenancy off, ``get_db`` uses ``app.state.db`` unchanged."""
    settings = Settings(
        _env_file=None,
        database_url="sqlite:///:memory:",
        secret_key=SECRET,
    )
    app = create_app(settings)
    app.state.db.create_all()
    try:
        with app.state.db.session() as session:
            session.add(
                User(
                    email="solo@efinges.test",
                    hashed_password=hash_password("correct horse battery staple"),
                    role=UserRole.RESIDENT,
                )
            )
            session.commit()

        with TestClient(app) as client:
            response = client.post(
                "/auth/token",
                data={"username": "solo@efinges.test", "password": "correct horse battery staple"},
            )

        assert response.status_code == 200
        # No tenant engine was ever created in single-tenant mode.
        assert len(app.state.tenant_engines) == 0
    finally:
        app.state.db.drop_all()
        app.state.db.dispose()


def test_tenant_engine_pool_is_bounded(tmp_path: Path) -> None:
    """The cache passes the configured pool bounds to each engine."""
    cache = TenantEngineCache(pool_size=3, max_overflow=2)
    engine = cache.get("acme", f"sqlite:///{tmp_path / 'acme.db'}")

    # SQLAlchemy exposes the configured pool size on the engine's pool.
    assert engine.pool.size() == 3  # type: ignore[attr-defined]
    cache.dispose_all()


def test_tenant_engine_can_query(tmp_path: Path) -> None:
    """A cached engine is usable for real queries."""
    cache = TenantEngineCache()
    engine = cache.get("acme", f"sqlite:///{tmp_path / 'acme.db'}")
    Base.metadata.create_all(engine)

    with engine.connect() as connection:
        assert connection.execute(text("SELECT 1")).scalar_one() == 1

    cache.dispose_all()
