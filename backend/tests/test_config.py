"""Tests for the multi-tenancy settings (see docs/multitenancy.md).

These pin down the configuration surface that the tenant resolution, registry,
and engine cache build on: the mode switch, the base domain and header used for
resolution, and the parsing of the static ``TENANTS`` fallback list.
"""

from __future__ import annotations

from app.config import Settings


def test_multi_tenancy_is_off_by_default() -> None:
    settings = Settings(_env_file=None)

    assert settings.tenant_mode == "single"
    assert settings.is_multi_tenant is False


def test_multi_tenancy_can_be_enabled() -> None:
    settings = Settings(_env_file=None, tenant_mode="multi")

    assert settings.tenant_mode == "multi"
    assert settings.is_multi_tenant is True


def test_resolution_defaults() -> None:
    settings = Settings(_env_file=None)

    assert settings.tenant_base_domain == "efinges.es"
    assert settings.tenant_header_name == "X-Tenant"
    assert settings.default_tenant_slug is None
    assert settings.control_database_url is None


def test_static_tenants_parse_into_a_mapping() -> None:
    settings = Settings(
        _env_file=None,
        tenants=(
            "acme=postgresql+psycopg://efinges:efinges@postgres:5432/efinges_tenant_acme,"
            "beta=postgresql+psycopg://efinges:efinges@postgres:5432/efinges_tenant_beta"
        ),
    )

    assert settings.static_tenants == {
        "acme": "postgresql+psycopg://efinges:efinges@postgres:5432/efinges_tenant_acme",
        "beta": "postgresql+psycopg://efinges:efinges@postgres:5432/efinges_tenant_beta",
    }


def test_static_tenants_ignore_blank_and_malformed_entries() -> None:
    settings = Settings(
        _env_file=None,
        tenants=" acme = postgresql+psycopg://host/acme , , broken ,beta=postgresql+psycopg://host/beta,",
    )

    assert settings.static_tenants == {
        "acme": "postgresql+psycopg://host/acme",
        "beta": "postgresql+psycopg://host/beta",
    }


def test_static_tenants_empty_by_default() -> None:
    settings = Settings(_env_file=None)

    assert settings.static_tenants == {}


def test_settings_read_multi_tenancy_from_environment(monkeypatch) -> None:
    monkeypatch.setenv("TENANT_MODE", "multi")
    monkeypatch.setenv("TENANT_BASE_DOMAIN", "example.com")
    monkeypatch.setenv("TENANT_HEADER_NAME", "X-Org")
    monkeypatch.setenv("DEFAULT_TENANT_SLUG", "acme")
    monkeypatch.setenv("CONTROL_DATABASE_URL", "postgresql+psycopg://host/efinges_control")

    settings = Settings(_env_file=None)

    assert settings.tenant_mode == "multi"
    assert settings.tenant_base_domain == "example.com"
    assert settings.tenant_header_name == "X-Org"
    assert settings.default_tenant_slug == "acme"
    assert settings.control_database_url == "postgresql+psycopg://host/efinges_control"
