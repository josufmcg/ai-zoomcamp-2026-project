"""Application settings loaded from environment variables.

Every value can be overridden with an environment variable (for example
``DATABASE_URL``, ``SECRET_KEY``, ``OTEL_EXPORTER_OTLP_ENDPOINT``). The
defaults below are safe for local development only and must never be used
in production.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration for the EFINGES backend."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # SQLAlchemy database URL. Defaults to a local SQLite file for
    # development; production and Docker use PostgreSQL.
    database_url: str = "sqlite:///./efinges.db"

    # SQLAlchemy database URL used by the test suite. Kept separate from
    # ``database_url`` so tests never touch the development database. The
    # default is an in-memory SQLite database; integration tests can point
    # this at a dedicated PostgreSQL database.
    test_database_url: str = "sqlite:///:memory:"

    # Secret used to sign JWTs. The default is a development-only placeholder
    # that is long enough for HMAC-SHA256 (which needs at least 32 bytes);
    # production must still replace SECRET_KEY with a strong random value.
    secret_key: str = "dev-only-secret-key-change-me-in-production"

    # Signing algorithm and token lifetime for the access tokens issued by
    # ``POST /auth/token`` (backlog task 6).
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60

    # Browser origins allowed to call the API (backlog task 14).
    #
    # The SPA is served from a different origin than the API (port 3000 versus
    # port 8000), so the browser sends every call as a cross-origin request and
    # refuses the response without an `Access-Control-Allow-Origin` header. The
    # list is explicit rather than `*` so credentials and the Authorization
    # header stay scoped to known frontends.
    #
    # Comma-separated in the environment, for example:
    # ``CORS_ALLOW_ORIGINS=http://localhost:3000,https://app.example.com``.
    cors_allow_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    @property
    def cors_origins(self) -> list[str]:
        """The allowed origins as a list, ignoring empty entries."""
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]

    # OpenTelemetry OTLP endpoint. When unset, telemetry is disabled.
    otel_exporter_otlp_endpoint: str | None = None

    # Service name reported to the observability pipeline.
    otel_service_name: str = "efinges-backend"

    # --- File storage (bill attachments) ------------------------------------
    #
    # Uploaded files live in an S3-compatible object store. ``s3`` talks to a
    # real service (MinIO locally, S3 in production); ``memory`` keeps objects
    # in a process-local dictionary and is what the unit suite uses, so tests
    # never need a network or a running container.
    storage_backend: Literal["s3", "memory"] = "s3"

    # Endpoint of the S3-compatible service, for example
    # ``http://minio:9000`` inside the compose network or
    # ``http://127.0.0.1:9000`` from the host. Leave unset to use the AWS
    # default endpoint resolution.
    s3_endpoint_url: str | None = None

    # Signing region. MinIO accepts any value; AWS requires the real one.
    s3_region: str = "us-east-1"

    # Bucket that holds every object. The backend creates it on first use when
    # it is missing, so a hand-started MinIO needs no manual setup.
    s3_bucket: str = "efinges-files"

    # Credentials for the object store. The defaults match the local MinIO
    # container; production must supply real credentials.
    s3_access_key_id: str = "efinges"
    s3_secret_access_key: str = "efinges-minio"

    # Path-style addressing (``http://host/bucket/key``) is required by MinIO
    # and most S3-compatible services; AWS accepts it too.
    s3_use_path_style: bool = True

    # Largest single file accepted, in bytes. Defaults to 30 MiB.
    file_max_size_bytes: int = 30 * 1024 * 1024

    # Content types accepted for upload, comma-separated. The declared type
    # must be in this list *and* the file's leading bytes must match it, so a
    # renamed executable cannot pose as a PDF.
    file_allowed_content_types: str = "application/pdf,image/jpeg,image/png,image/webp"

    @property
    def allowed_content_types(self) -> frozenset[str]:
        """The accepted upload content types, ignoring empty entries."""
        return frozenset(
            entry.strip().lower()
            for entry in self.file_allowed_content_types.split(",")
            if entry.strip()
        )

    # --- Multi-tenancy (see docs/multitenancy.md) ---------------------------
    #
    # ``single`` keeps the original behavior: one process-wide database from
    # ``DATABASE_URL`` and no tenant resolution. ``multi`` resolves a tenant per
    # request and routes database access to that tenant's database. The default
    # is ``single`` so existing deployments, tests, and CI are unaffected until
    # multi-tenancy is switched on explicitly.
    tenant_mode: Literal["single", "multi"] = "single"

    # Base domain used to derive the tenant slug from the request host, for
    # example ``efinges.es`` turns ``acme.efinges.es`` into the slug ``acme``.
    # A host that is not a subdomain of this value (or is the bare base domain)
    # resolves to no tenant.
    tenant_base_domain: str = "efinges.es"

    # Header consulted as a fallback when the host carries no tenant slug. It is
    # intended for local development and tests (``X-Tenant: acme``); production
    # traffic is expected to resolve the tenant from the subdomain.
    tenant_header_name: str = "X-Tenant"

    # Connection string for the control-plane database that stores the tenant
    # registry (slug -> database). When unset, the registry falls back to the
    # static ``TENANTS`` configuration below, which is enough for local
    # development.
    control_database_url: str | None = None

    # Static tenant registry used when ``control_database_url`` is unset. A
    # comma-separated list of ``slug=database_url`` pairs, for example:
    # ``TENANTS=acme=postgresql+psycopg://efinges:efinges@postgres:5432/efinges_tenant_acme``.
    tenants: str = ""

    # Slug used when a request resolves no tenant in ``multi`` mode. Leave unset
    # to reject such requests with 404; set it to fall back to a default tenant.
    default_tenant_slug: str | None = None

    # Bounded connection pool applied to each per-tenant engine so a single
    # tenant cannot exhaust PostgreSQL connections. In production PgBouncer
    # sits in front of PostgreSQL, so these stay small. Ignored for in-memory
    # SQLite (which uses a single shared connection).
    tenant_pool_size: int = 5
    tenant_max_overflow: int = 5

    @property
    def is_multi_tenant(self) -> bool:
        """True when the application resolves a tenant per request."""
        return self.tenant_mode == "multi"

    @property
    def static_tenants(self) -> dict[str, str]:
        """Parse ``TENANTS`` into a ``{slug: database_url}`` mapping.

        Empty entries and entries without a ``=`` are ignored so a trailing
        comma or a stray blank line never breaks startup.
        """
        registry: dict[str, str] = {}
        for entry in self.tenants.split(","):
            entry = entry.strip()
            if not entry or "=" not in entry:
                continue
            slug, _, database_url = entry.partition("=")
            slug = slug.strip()
            database_url = database_url.strip()
            if slug and database_url:
                registry[slug] = database_url
        return registry


@lru_cache
def get_settings() -> Settings:
    """Return the cached application settings."""
    return Settings()
