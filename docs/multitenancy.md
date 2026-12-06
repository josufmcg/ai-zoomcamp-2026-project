# EFINGES - Multi-Tenancy Design

This document describes how EFINGES is prepared to run as a **shared
multi-tenant application** with **one independent PostgreSQL database per
tenant**, while staying fully backward compatible with the current
single-tenant development stack. It is the reference for the code changes that
implement tenant resolution, per-tenant database routing, migration fan-out,
and tenant-aware observability.

> Status: design + incremental implementation. The infrastructure pieces
> (reverse proxy, PgBouncer, backups, TLS) are intentionally out of scope for
> now; this document covers the application-level groundwork that makes them
> possible later without rewriting domain logic.

## 1. Goals and non-goals

**Goals**

- One shared `backend` + `frontend` application tier serving many tenants.
- **One PostgreSQL database per tenant** on a shared PostgreSQL 17 instance.
- Resolve the tenant per request from the host (subdomain), with a header
  fallback for local development and tests.
- Route database access to the resolved tenant's database safely, with a
  bounded connection pool per tenant.
- Propagate `tenant.id` / `tenant.slug` into OpenTelemetry traces, metrics, and
  logs so Grafana can filter per tenant.
- Keep a clean upgrade path to a **dedicated** backend/database for a
  high-value or compliance-sensitive tenant.
- Stay **backward compatible**: with multi-tenancy off, the app behaves exactly
  as it does today.

**Non-goals (for now)**

- Reverse proxy, TLS, PgBouncer, automated backups, and resource limits. These
  are infrastructure concerns tracked separately; the application is designed so
  they can be added without code changes.
- Row-level security inside a single shared schema. Tenants are isolated by
  **separate databases**, not by a `tenant_id` column.

## 2. Tenant model

A **tenant** is a property management firm (*gestoría*). Each tenant owns its
own database and its own set of users, communities, bills, incidences, and
initiatives. Nothing is shared between tenants except the application code and
the observability stack.

| Field | Description |
| --- | --- |
| `slug` | Stable identifier, lowercase `[a-z0-9-]`, e.g. `acme-gestoria`. Used in the subdomain and the database name. |
| `name` | Human-readable display name. |
| `database_url` | SQLAlchemy connection string for the tenant's database. |
| `status` | `active` or `disabled`. A disabled tenant is rejected at resolution time. |
| `custom_domain` | Optional fully-qualified host mapped to this tenant (e.g. `comunidades-acme.es`). |

**Naming conventions**

- Slug: `^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`.
- Database name: `efinges_tenant_<slug>` with `-` replaced by `_`.
- Control-plane database: `efinges_control`.

## 3. Tenant resolution

Resolution happens once per request, in a FastAPI dependency, and produces a
`TenantContext` (or `None` in single-tenant mode). The order is:

1. **Subdomain** (primary). Given `tenant_base_domain = efinges.es`, the host
   `acme.efinges.es` resolves to slug `acme`. The bare base domain
   (`efinges.es`) and any host that is not a subdomain of it resolve to no
   tenant.
2. **Custom domain**. A host mapped to a tenant through its `custom_domain`
   column (e.g. `comunidades-acme.es`) resolves to that tenant. Only the
   control database can map custom domains.
3. **Header** (fallback). When the host carries no slug, the `X-Tenant` header
   is consulted. This is intended for local development and tests.
4. **Default** (optional). When neither yields a tenant, `default_tenant_slug`
   is used if configured; otherwise the request is rejected with `404`.

A tenant that exists but is **disabled** is rejected with `403`. The resolved
tenant is **cross-checked against the authenticated user**: the JWT carries a
`tenant` claim, and a token issued for tenant A is rejected with `403` when
used on tenant B's host.

```mermaid
flowchart TD
    A[Incoming request] --> B{multi-tenant mode?}
    B -- no --> Z[Use DATABASE_URL engine]
    B -- yes --> C[Parse host subdomain]
    C -- slug found --> E[Look up tenant in registry]
    C -- no slug --> C2[Look up custom domain]
    C2 -- found --> E
    C2 -- none --> D[X-Tenant header]
    D -- slug found --> E
    D -- none --> F{default_tenant_slug set?}
    F -- yes --> E
    F -- no --> G[404 unknown tenant]
    E -- not found --> G
    E -- disabled --> G2[403 tenant disabled]
    E -- found --> H[Cross-check against token tenant]
    H -- mismatch --> I[403 forbidden]
    H -- ok --> J[Use tenant engine from cache]
```

## 4. Tenant registry

The registry maps a slug to a tenant record. Two sources, in priority order:

1. **Control-plane database** (`control_database_url`): a small
   `efinges_control` database with a `tenants` table. This is the production
   source of truth and lets tenants be added without redeploying. It has its
   **own Alembic environment** (`backend/alembic_control/`) so tenant-schema
   migrations and control-plane migrations never interfere.
2. **Static configuration** (`TENANTS`): a comma-separated list of
   `slug=database_url` pairs. This is the **development fallback** and requires
   no extra database.

When `control_database_url` is unset, the static list is used. This keeps local
development and tests simple while the control-plane database remains the
production path.

## 5. Per-tenant engine and pooling

Each tenant gets its own SQLAlchemy `Engine`, created lazily on first use and
cached on `app.state.tenant_engines` in a `TenantEngineCache`. The cache:

- Creates an engine per slug with a **bounded pool** (`TENANT_POOL_SIZE`,
  `TENANT_MAX_OVERFLOW`) so a single tenant cannot exhaust PostgreSQL
  connections.
- Is structured so an **LRU eviction** policy can be added later to cap memory
  on a small VPS (evict idle tenants, dispose their pools). The cache already
  exposes `dispose(slug)` for that purpose.
- Disposes every engine on application shutdown.

`get_db` selects the session's engine from the resolved tenant: in multi-tenant
mode it uses the tenant's cached engine, and in single-tenant mode it uses the
process-wide engine from `DATABASE_URL` exactly as before.

In production, PgBouncer sits in front of PostgreSQL in **transaction pooling**
mode, so the per-tenant pools stay small and the total connection count stays
bounded regardless of how many tenants exist.

## 6. Migrations across tenants

Tenant databases share one schema, so they are migrated by a **fan-out** script
(`backend/scripts/migrate_tenants.py`, run with `make migrate-tenants`) that:

1. Reads every tenant from the registry.
2. Runs `alembic upgrade head` against each tenant's database.

Disabled tenants are skipped unless `--include-disabled` is passed, and a
failure on one tenant is recorded without stopping the rest (the script exits
non-zero if any tenant failed). The core `run_migrations(registry, runner)`
takes a runner callable, so the fan-out is unit-tested with a fake runner.

The existing single-database `alembic` command is unchanged for development.
The control-plane database is migrated separately with its own Alembic
environment (`make migrate-control`).

## 7. Observability

The centralized observability stack (one `otel-collector`, `prometheus`,
`loki`, `tempo`, `grafana`) is **not** replicated per tenant. Instead, the
backend enriches telemetry with tenant attributes:

- **Traces:** `tenant.id` and `tenant.slug` set on the request span.
- **Metrics:** the same attributes added to the request counter.
- **Logs:** the resolved tenant is stored in a `contextvars.ContextVar`
  (`app.tenants.context`) for the duration of the request, so any log record
  emitted during handling can read it via `get_current_tenant()`.

The `RequestMetricsMiddleware` resolves the tenant once per request (reusing the
same resolver as the request dependency), stores it in the context variable, and
adds the attributes to the span and counter. Resolution failures are ignored by
the middleware — the request dependency still raises the proper `404`/`403`, and
the span simply carries no tenant attributes. In single-tenant mode the
attributes are absent.

Because the attributes are attached to spans and metrics (not only to the
resource), Grafana can filter and group by `tenant.slug` across traces, metrics,
and logs without a per-tenant stack.

## 8. Frontend runtime configuration

The SPA is built **once** and served for every tenant, so the backend URL
cannot be baked in at build time alone. At startup the app fetches
`/config.json` from the web root and uses its `apiBaseUrl` when present:

- `apiBaseUrl` set to a URL → the SPA calls that backend.
- `apiBaseUrl` set to `""` → **same-origin**: the SPA calls the API on its own
  host (the production multi-tenant default, where the reverse proxy routes
  `/api` to the backend).
- `apiBaseUrl` absent or the file missing → the build-time `VITE_API_URL` is
  used, so local development is unchanged.

The loader (`frontend/src/services/runtimeConfig.ts`) never throws: a missing
file, a non-2xx response, or a network error all fall back to the build-time
URL. `apiClient.ts` resolves the base URL per request via `resolveApiBaseUrl()`,
so a single image serves every tenant without a rebuild.

## 9. Upgrade path to dedicated instances

Because tenant resolution and database routing are isolated behind the
`TenantContext` + `TenantEngineCache` seam, a high-value tenant can later be
pointed at a **dedicated backend instance** or a **dedicated database** by
changing only its registry entry — no domain logic changes. The registry's
`database_url` is already per-tenant, so "dedicated database" is a
configuration change, and "dedicated instance" is a deployment change that
reuses the same code.

## 10. Configuration reference

| Setting | Default | Purpose |
| --- | --- | --- |
| `TENANT_MODE` | `single` | `single` or `multi`. |
| `TENANT_BASE_DOMAIN` | `efinges.es` | Base domain for subdomain resolution. |
| `TENANT_HEADER_NAME` | `X-Tenant` | Header fallback for local dev/tests. |
| `CONTROL_DATABASE_URL` | _(unset)_ | Control-plane database; unset uses `TENANTS`. |
| `TENANTS` | _(empty)_ | Static `slug=database_url` list (dev fallback). |
| `DEFAULT_TENANT_SLUG` | _(unset)_ | Fallback tenant when none resolves. |
| `TENANT_POOL_SIZE` | `5` | Per-tenant engine pool size. |
| `TENANT_MAX_OVERFLOW` | `5` | Per-tenant engine max overflow connections. |

Frontend runtime configuration (`/config.json`, served from the web root):

| Field | Default | Purpose |
| --- | --- | --- |
| `apiBaseUrl` | `VITE_API_URL` | Backend base URL; `""` means same-origin. |
| `tenant` | _(unset)_ | Tenant slug for display only (server resolves the tenant). |

## 11. Backward compatibility

Multi-tenancy is **opt-in**. With `TENANT_MODE=single` (the default):

- No tenant is resolved and no registry is consulted.
- `get_db` uses the single process-wide engine from `DATABASE_URL`, exactly as
  before.
- Telemetry carries no tenant attributes.
- The frontend falls back to the build-time `VITE_API_URL` when `/config.json`
  is absent.

This keeps the existing development stack, unit tests, integration tests, and
CI green while the multi-tenant path is built out incrementally.
