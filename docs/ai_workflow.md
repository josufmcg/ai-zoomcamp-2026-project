# AI-assisted workflow record

This document records **how** AI coding assistants were used to build EFINGES:
the task delegations (prompts) given to the models, the context files they were
given, how each result was reviewed by a human, and how it was verified with
tests and commands. It is the concrete record that `docs/ai_policy.md` (section
2, "Keep a record") and the pull request audit template
(`.github/pull_request_template.md`) point at, and it satisfies backlog task 22.

The goal is auditability: a reviewer who was not present should be able to
reconstruct **what was asked, what the model produced, and how it was checked**,
and then reproduce it. Where this document disagrees with a stricter rule in
`AGENTS.md`, `docs/ai_policy.md`, or `docs/agent-permissions.md`, the stricter
rule wins.

## 1. Ground rules used for every task

Three rules shaped every AI interaction in this project:

1. **One backlog task per delegation.** Each prompt named the exact
   `docs/backlog.md` task and restated its goal, so the work stayed a single
   reviewable unit with its own tests.
2. **Point at the source of truth, do not restate it.** Prompts referenced
   `AGENTS.md`, `docs/specs.md`, and `docs/architecture.md` instead of copying
   the domain rules into the prompt, so the model worked from the same files the
   review used.
3. **Demand verification, not prose.** Every result was accepted only after the
   relevant command was run in the real environment and its real output was
   seen. "The model said the tests pass" was never accepted as evidence.

Personal data, credentials, `.env` contents, and real database rows were never
placed in a prompt; examples used synthetic values from `.env.example` and the
documented `dev-only-...` defaults. The only tool that touches database
structure, `backend/scripts/mock_mcp_server.py`, returns table and column
metadata and never a row or a connection — see `docs/agent-permissions.md`.

## 2. The supporting extension pack

The workflow reuses the artifacts from backlog task 20 rather than inventing new
ones each time:

| Artifact | Role in the workflow |
| --- | --- |
| `AGENTS.md` | Project context, required domain behavior, and the validation-command list given to every session. |
| `.github/copilot-instructions.md` | Entry point that tells the assistant to follow `AGENTS.md` and the backlog. |
| `.github/prompts/implement-backlog-task.prompt.md` | The default delegation for one backlog task. |
| `.github/prompts/diagnose-failing-check.prompt.md` | The delegation for "this check is red, find the cause before editing". |
| `.github/prompts/review-api-change.prompt.md` | The delegation for checking an API change across router, schema, access rules, contract, and frontend. |
| `.github/agents/bug-hunter.agent.md` | A read-only subagent that reports only evidence-backed defects, ranked by severity. |
| `backend/scripts/mock_mcp_server.py` | A read-only, metadata-only stdio MCP server exposing the SQLAlchemy schema. |
| `.pre-commit-config.yaml` | Blocks staged hard-coded secrets and a drifted `openapi.yaml`. |
| `.github/workflows/ci.yml` | Runs lint, both test suites, the frontend build, and both image builds on every push and pull request. |

The typical delegation for a task was:

```text
Implement backlog task <N> from docs/backlog.md.

Before changing code, read AGENTS.md, the relevant backlog entry, and any
related specification or architecture section. Inspect the current worktree and
preserve unrelated changes. Implement only this task, following existing
patterns, with focused tests and directly related documentation. For API
changes, regenerate openapi.yaml with `make openapi` and update any affected
frontend client use. Run the smallest relevant checks, then report changed
files, validation results, and any remaining limitations. Do not commit unless
explicitly requested.
```

Two human habits sat on top of that pattern for nearly every task:

- **The result was read line by line and the model's claims were spot-checked**
  against the file, not trusted. When a claim and the file disagreed, the file
  won.
- **Everything was verified in the real environment** — `uv run pytest`,
  `npm test`, `npm run build`, and (for backend changes) the live Docker Compose
  PostgreSQL at `127.0.0.1:5432`, not only the in-memory SQLite used by unit
  tests.

## 3. Worked examples per phase

Each example below shows the **prompt** (the delegation), the **result** (what
the model produced), and the **correction or approval** (what the human review
and the tests changed or accepted). These are real, verifiable artifacts: the
file names, migration revisions, and test counts can be checked in the
repository.

### Phase A — Foundations (task 3, Docker Compose environment)

**Prompt.** "Implement backlog task 3: add `Dockerfile.backend`,
`Dockerfile.frontend`, and a `docker-compose.yml` with `backend`, `frontend`,
and `postgres`. The frontend image must receive the backend URL as a
`VITE_API_URL` build argument (never `NEXT_PUBLIC_API_URL`). Configure the
backend `DATABASE_URL` to point at the postgres service, add health checks, a
named volume for postgres data, and a default subnet of `10.215.25.0/24`. Add a
Makefile with `up`, `down`, `logs`, `test`, and `url`."

**Result.** `Dockerfile.frontend` built the Vite bundle with
`ARG VITE_API_URL` / `ENV VITE_API_URL`, the compose file wired
`VITE_API_URL` as a build arg, and `make up` used `docker compose up --build -d
--wait`.

**Correction / approval.** Review found a real operational gap rather than a
code bug: because Vite **inlines** `VITE_API_URL` at build time, a running
container keeps the old backend URL until the image is rebuilt. This was
recorded as the rule "the running Compose images are stale after any code edit —
rebuild before verifying" and later written up in `docs/operations.md`. The
task's own tests and `make up` (all services reaching `healthy`) were the
acceptance evidence. Approved after the rebuild behaviour was documented.

### Phase B — Data and identity (task 5, property hierarchy models)

**Prompt.** "Implement backlog task 5: add SQLAlchemy models for Community,
Building, and Unit with a unit type restricted to apartment, garage, or storage,
plus a Tag model attachable to buildings or units. Create the initial Alembic
migration and configure separate database URLs for development and tests. Add
model tests covering hierarchy creation and invalid unit types."

**Result.** `app/models.py` with a native PostgreSQL enum plus a SQLite `CHECK`
for `UnitType`, the M2M `building_tags` / `unit_tags` tables, and an
autogenerated migration.

**Correction.** The autogenerated migration emitted the SQLite `CheckConstraint`
**twice**, and the downgrade did not drop the PostgreSQL enum, so an
upgrade/downgrade round-trip would fail on PostgreSQL. The human rewrote the
migration by hand (`037df15570b5`) to drop the enum explicitly in `downgrade`,
and turned that into a standing rule in `AGENTS.md`: "Write new Alembic
migrations by hand in the established style (explicit enum `drop()` in
`downgrade`); autogenerate emits SQLite `CHECK` constraints twice." The
reviewer then **proved** the fix by round-tripping `alembic upgrade head` /
`alembic downgrade base` against both in-memory SQLite and the live PostgreSQL
container, and by confirming no autogenerate drift remained. Approved.

### Phase C — Backend domain (task 8, property and tag management endpoints)

**Prompt.** "Implement backlog task 8: CRUD endpoints for communities,
buildings, units, and tags. Administrators may access everything; managers may
only access properties they are assigned to; residents have read access limited
to their own units. Test the CRUD flows and all three role boundaries."

**Result.** Routers with role dependencies and a shared `app/access.py` that
answers the scoping questions in one place.

**Correction (the most important one in the project).** Two defects surfaced on
the same scoping path, one of them a **security bug**, not just an error:

- Writing scoping as a plain `query.join(Building)` and then filtering by
  `?community_id=` joined `buildings` twice and returned
  `500 Internal Server Error` ("ambiguous column").
- Worse, a resident-scoped predicate written as a bare
  `Unit.assignments.any(...)` (instead of the correlated
  `Bill.unit.has(Unit.assignments.any(...))`) added `units` to the `FROM` clause
  as a cartesian product and matched **every** row — leaking other residents'
  data.

The human corrected `app/access.py` to express every scope rule as a correlated
`EXISTS` built from the relationship of the entity being filtered
(`X.unit.has(...)`, `Unit.tags.any(...)`), and added a rule to `AGENTS.md`:
"Access rules ... live in `backend/app/access.py`. Do not reimplement scoping in
a router." To prevent a silent regression, the human wrote
`backend/scripts/scope_audit.py`, which drives all 27 list endpoints as an
administrator, a manager, and a resident and compares each response against an
independently computed expectation. It reproduced both failures and passed on
the fixed code. The full session is recorded in `docs/operations.md` (entry 2).
Approved only after the audit script passed against the live PostgreSQL.

### Phase D — Frontend features (task 14, login and role-based navigation)

**Prompt.** "Implement backlog task 14: add a login page calling `/auth/token`,
store the JWT and role, attach the Bearer token to every API request through the
shared client, add a navigation shell with role-filtered links, a logout action,
and protected routes redirecting signed-out users to login. Test token
attachment, logout, and route guarding."

**Result.** `src/auth/` (context, provider, `RequireAuth`, navigation model),
`src/services/session.ts`, and role-filtered routes, with Vitest coverage.

**Correction.** The unit tests were green, but browser verification failed:
every API call was discarded because the SPA (`:3000`) and the API (`:8000`) are
different origins and **no CORS middleware existed**. The human added a
`cors_allow_origins` setting, `CORSMiddleware` in `create_app`, a
`tests/test_cors.py` backend test, and the rule in `AGENTS.md` that the backend
must allow the frontend origin. A second correction came from the same session:
two competing navigations (the page navigating *and* the route guard navigating)
lost the `state.from` redirect target, so navigation was consolidated into
`LoginRoute`. Approved after the browser served the rebuilt bundle and the
guard redirected correctly.

### Phase E — Quality and delivery (task 18, integration test suite)

**Prompt.** "Implement backlog task 18: create a separate integration test
location run against a dedicated test database, clearly distinct from unit
tests. Cover the three key workflows from the architecture document ... Document
the command that runs only the integration suite."

**Result.** `backend/tests/integration/` with a session-scoped app and the three
workflow files.

**Correction.** The first test passed and every test after it failed with "no
such table". Review traced it to the test client being used as a context
manager: exiting ran the application lifespan, which calls
`database.dispose()`, and for the session-scoped in-memory SQLite database
(`StaticPool`) that destroys the only connection — and the database — after the
first test. The human fixed it by building the app once per session and **not**
entering the client as a context manager, then created the schema with
`create_all()` and wiped (never dropped) tables between tests. The fix was
verified by running the full suite (13 tests) against **both** in-memory SQLite
and the live PostgreSQL `efinges_test` database. Recorded in `docs/operations.md`
(entry 4). Approved.

A second Phase E example is task 19 (CI): the model's first Ruff pass raised
`F821` on the string relationship annotations like `Mapped["Unit"]`. The human
resolved it with `TYPE_CHECKING` imports instead of `# noqa` suppressions, and
pinned the GitHub Actions versions to the newest majors that still run on
Node 20 runners. Approved after `make lint`, both suites, and the frontend build
passed locally and mirrored what CI runs.

A third Phase E example is task 23 (demo seed data). **Prompt.** "Add an
idempotent seed script, runnable with one documented command, that creates one
administrator, one manager, and three residents, a two-building community with
apartments, garages, and storage units, tags, resident assignments, bills in all
three statuses, one incidence per lifecycle stage with comments, and one open
initiative with a few votes. Ensure re-running the script does not duplicate
data."

**Result.** `backend/scripts/seed_demo.py` with per-row natural-key lookups, a
`run()` that commits once, a `--reset` flag, and tests in
`backend/tests/test_seed_demo.py`.

**Correction.** The idempotent path was green on the first run, but the human
ran the script a second time (twice) and then exercised `--reset`: deleting the
community relied on `ON DELETE CASCADE`, which SQLite does **not** enforce
unless foreign keys are switched on, so the initiative options survived and the
re-insert hit the `(initiative_id, position)` unique constraint. The reset was
rewritten to delete every level explicitly (options, votes, comments, bills,
assignments, and the tag association rows) before the parents, and the tests
were extended to assert that a second run creates zero rows and that `--reset`
leaves a hand-made community and account untouched. Verified against both
SQLite and the live Compose PostgreSQL. Approved.

## 4. Verification evidence (acceptance commands)

Every change was accepted only when the commands it affected passed. The
standing set, also listed in `AGENTS.md`:

```bash
make lint          # Ruff check + format check (backend), ESLint (frontend)
make test          # backend unit suite (uv run pytest) + frontend Vitest
make integration   # three end-to-end workflows against a dedicated PostgreSQL
make openapi-check # fails if openapi.yaml drifted from the backend schema
make build         # frontend production build (type-checks first)
make security      # refreshes the Bandit and Trivy reports under security/
```

For anything touching the database, the checks were also run against the **live
Docker Compose PostgreSQL**, not only the in-memory SQLite the unit suite uses;
for anything touching the API surface, `make openapi` was re-run and
`openapi.yaml` committed together with the change.

The audit trail for each task is therefore: the recorded prompt and context
(this document and the reusable templates), the committed diff, the human
review (visible in the pull request), the passing checks above, and — where
relevant — the scan reports under `security/`.

## 5. Corrections log

The corrections in section 3 share a pattern worth calling out: the model's
first draft was usually structurally correct and its unit tests usually passed,
but the defects that mattered were the ones only a **second, independent check**
exposed — a round-trip against real PostgreSQL, a scope audit written from an
independent expectation, a look in the actual browser, or a run against the
dedicated integration database. This is why the workflow never stopped at "the
tests pass":

| Task | Model result | Correction / independent check |
| --- | --- | --- |
| 3 | Compose stack built and started | Rebuild required because Vite inlines `VITE_API_URL` at build time |
| 5 | Autogenerated migration | Rewritten by hand; enum `drop()` added; upgrade/downgrade round-tripped on SQLite and PostgreSQL |
| 8 | Scoping in a shared module | Plain join → ambiguous-column 500; bare `.any()` → data leak. Rewritten as correlated `EXISTS`, guarded by `scope_audit.py` |
| 14 | Login and routes with green tests | CORS middleware missing; competing navigations lost the redirect target |
| 18 | Session-scoped integration app | Lifespan `dispose()` destroyed the in-memory DB; client no longer used as a context manager |
| 19 | Ruff/CI configuration | `F821` fixed with `TYPE_CHECKING` imports; action versions pinned for Node 20 runners |
| 23 | Idempotent demo seed | Second run and `--reset` re-tested by hand; reset rewritten to delete every level explicitly because SQLite skips `ON DELETE CASCADE` |

## 6. Reproducing and auditing a change

To reconstruct any task in this project:

1. Read the backlog entry for the task in `docs/backlog.md` — that is the
   delegation's goal and definition of done.
2. Points at the same context the model was given: `AGENTS.md`,
   `docs/specs.md`, and `docs/architecture.md`.
3. Inspect the committed diff for that task and compare it with the
   "correction" noted here and with the review checklist in
   `.github/pull_request_template.md`. Two examples of that checklist applied to
   a real change — both ending in "changes requested" after a defect was caught
   — are in `docs/pr_audits/` (tasks 5 and 8).
4. Re-run the acceptance commands from section 4 and confirm they pass.
5. Where a defect was found, re-read the matching `docs/operations.md` entry,
   which records the symptom, evidence, root cause, fix, and verification.

Because the context files and the reusable prompts are versioned with the code,
a reviewer can replay the same delegation and check whether the model now
produces the corrected result directly — which is the strongest available proof
that the correction was real and durable.

## 7. Browser tab icon

**Prompt.** "Can you use the main icon as the browser tab icon, or create a very
simple version of it?"

**Context.** `frontend/src/components/Icons.tsx` defines the existing
`BuildingMark`, and `frontend/index.html` is the Vite HTML entry point.

**Result and review.** Added `frontend/public/favicon.svg` using the same
building mark and EFINGES brand color, and linked it from the HTML head. The
SVG was checked against the inline mark. The production build could not be
verified in this environment: the installed Node.js is 14.19, below the
frontend's declared minimum of 20.19.

## 8. Frontend runtime and dependency security updates

**Prompt.** "I switched to version 22. Would it be convenient to update the
versions to avoid potential vulnerabilities? Can you update the Dockerfile too
to a later version?"

**Context.** `frontend/.nvmrc`, `frontend/package.json`,
`frontend/package-lock.json`, `Dockerfile.frontend`, `AGENTS.md`, and
`docs/architecture.md`.

**Result and review.** Preserved the user's existing Node 22 `.nvmrc` change,
raised the package engine minimum to Node 22.12, moved the frontend build image
to `node:22-alpine`, and updated its nginx runtime image from 1.27 to 1.31.
`npm audit fix` applied compatible dependency security updates; the remaining
Vitest advisories required a major upgrade, so Vitest was raised from 3.x to
5.1.2. The final dependency audit reported zero vulnerabilities.

**Verification.** `npm test` passed (22 files, 148 tests), `npm run lint`,
`npm run build`, `make lint`, and `make test` passed (228 backend tests and 148
frontend tests). `docker build -f Dockerfile.frontend -t efinges-frontend:local
.` could not be verified because the Docker Desktop Linux engine returned an
API error; retry after starting Docker returned the same error.

## 9. Manager property tree filters and collapse controls

**Prompt.** "In Properties Panel, add inputs to filter communities by name and
units by name, a unit-type filter, and a toggle on each community block to show
or hide its units."

**Context.** `AGENTS.md`, the frontend feature requirements in
`docs/backlog.md` (task 16), `frontend/src/pages/manager/PropertyTreeSection.tsx`
and its tests, and the English and Spanish translation dictionaries.

**Result and review.** Added case-insensitive client-side name filters, a unit
type selector, and independent accessible collapse controls for community
details. Unit filters hide non-matching units and communities/buildings without
matches; combining filters narrows the tree. Added focused tests for each
filter and for collapsing/reopening a community. During review, adding a
second community to test filtering exposed ambiguous selectors in the existing
creation tests; those queries were scoped to their community/building before
acceptance.

**Follow-up prompt.** "I need the communities details (buildings) hidden by
default, units hidden inside buildings like in communities, and a toggle button
instead of 'Show/Hide details' text."

**Follow-up result and review.** Both disclosure levels now start collapsed.
Each building has its own unit disclosure state, independent of its community.
Replaced visible Show/Hide labels with chevron icon buttons while retaining
localized accessible names and `aria-expanded` state. Updated the focused tests
to verify default collapse and independent expansion.

**Verification.** `make lint` passed; `make test` passed (228 backend tests and
151 frontend tests); `cd frontend && npm run build` passed, including the
TypeScript check.

## 10. Frontend reload Makefile shortcut

**Prompt.** "Can you create a shortcut in Makefile to reload the frontend?"

**Context.** `Makefile`, `docker-compose.yml`, the frontend image setup in
`Dockerfile.frontend`, and the Makefile shortcut instructions in the root and
frontend READMEs.

**Result and review.** Added `make frontend-reload` to rebuild and force-recreate
only the Compose frontend service, without restarting its dependencies. The
target passes through configured ports and explicitly provided `VITE_API_URL`
values while allowing Compose's `.env` file to supply the URL by default.
Updated the usage docs to distinguish this from `make up`, which rebuilds the
full stack.

**Verification.** `make -n frontend-reload` and its explicit-URL variant were
checked to confirm the commands select only the frontend service. `make lint`
and `make test` passed.

## 11. Multi-tenant groundwork (per-tenant databases)

**Prompt.** "I am now focused on the infrastructure of this project. Analyze the
following task and ask me what you need: [architectural brief for a
cost-optimized multi-tenant deployment — shared app tier, one PostgreSQL
database per tenant, PgBouncer, centralized observability, reverse proxy,
backups]. After finishing the analysis, divide the task into multiple steps and
we will start updating the project. Do not start the steps automatically, let me
check every step."

**Context.** `AGENTS.md`, `docker-compose.yml`, `Makefile`,
`backend/app/{config,database,dependencies,main,security,telemetry}.py`,
`backend/alembic/env.py`, `frontend/src/services/apiClient.ts`, and
`docs/architecture.md`.

**Result and review.** The model first **audited** the current stack and asked
eight blocking questions (deliverable scope, tenant resolution, registry
location, engine management, migrations, frontend routing, observability
attributes, backward compatibility) before writing any code. The human chose:
code-only groundwork (no proxy/PgBouncer/backup yet), subdomain resolution with
a header fallback, a control-plane registry with a static dev fallback, a lazy
per-tenant engine cache, a migration fan-out, runtime frontend config, and
opt-in backward compatibility. The work was then delivered as eight reviewable
steps, each stopped for approval:

1. Design doc (`docs/multitenancy.md`) + settings.
2. Tenant registry + separate control-plane Alembic environment.
3. Tenant resolution dependency + token/tenant cross-check.
4. Per-tenant engine cache + `get_db` rewiring.
5. OTel tenant propagation (`tenant.id` / `tenant.slug`).
6. Migration fan-out script + `make migrate-tenants`.
7. Frontend runtime config (`/config.json`).
8. Documentation and validation.

**Correction.** During step 6 the fan-out reported success but migrated the
wrong database: `alembic/env.py` unconditionally overwrote the per-tenant URL
with the settings URL. The fix (only fall back when no URL is set) was verified
by migrating two throwaway SQLite tenant databases and confirming each got the
full schema; it is recorded in `docs/operations.md` (entry 5).

**Verification.** Each step ran its focused tests plus the full backend suite
(306 tests) and the frontend suite (162 tests); `ruff check`/`format --check`,
`tsc --noEmit`, ESLint, and `vite build` all passed. Multi-tenancy is opt-in, so
the existing single-tenant stack, tests, and CI stayed green throughout.

## 12. Bill file attachments with S3-compatible storage

**Prompt.** "I would like to add the capabilities to upload files for bills
(More than one file, 30MB max per file). For this, I would like also to use a
compatible S3 technology to test locally. In case I would need to use more files
in other parts, I would also like to track it in database (files table, for
example) to store the file data and metadata needed and create a relation m2m
for bills. Help me to define this first. Ask me what you need and plan the
modification divided in multiple steps. After creating the analysis, do not
start automatically, I'll check every step and commit after it is validated."

**Context.** `AGENTS.md`, `docs/specs.md`, `docs/architecture.md`,
`docs/backlog.md`, `docker-compose.yml`, `Makefile`, `backend/app/config.py`,
`backend/app/{access,main,dependencies}.py`, `backend/app/models/*`,
`backend/app/routers/bills.py`, `backend/app/schemas/*`,
`backend/alembic/env.py`, `backend/tests/{conftest,test_bills}.py`,
`backend/tests/integration/conftest.py`, `frontend/src/services/apiClient.ts`,
`frontend/src/pages/{manager,resident}/*`, and `.github/workflows/ci.yml`.

**Result and review.** The model asked nine blocking questions before writing
any code (S3 emulator, transfer mode, content-type policy, per-bill file cap,
deduplication, tenant key layout, deletion semantics, frontend scope, and test
strategy). The human accepted every recommended default: MinIO, backend-proxied
transfers, a PDF/JPEG/PNG/WebP allowlist, no per-bill cap, SHA-256 stored but no
deduplication, one bucket with a tenant prefix, hard delete, the full frontend
UI, and a fake store for unit tests with real MinIO in integration. The work was
then delivered as six reviewable steps:

1. Storage abstraction (`StorageBackend` protocol, boto3 S3 backend, in-memory
   test double) plus MinIO in the compose stack.
2. `files` table and the `bill_files` association, with a hand-written Alembic
   migration and the access rules in `access.py`.
3. The four file endpoints (list, upload, download, delete) with atomic
   validation, plus the re-exported `openapi.yaml`.
4. The frontend API client (`formData` support, blob download) and the file
   service.
5. The shared `BillAttachments` component wired into the manager and resident
   bill views.
6. The integration workflow against real MinIO, CI wiring, and the security and
   operations artifacts.

**Correction.** The upstream `minio/minio` and `minio/mc` community images were
withdrawn from Docker Hub mid-task, so the stack could not start. The compose
file was repointed at `bitnamilegacy/minio:2025.7.23-debian-12-r5` (same server
binary, different data path and an entrypoint that creates the bucket from
`MINIO_DEFAULT_BUCKETS`), which let the `minio-init` container be dropped. The
full diagnosis is recorded in `docs/operations.md` (entry 6). A second
correction: the refreshed Trivy scan surfaced a Critical `certifi` finding
reached transitively through `requests`, cleared by pinning
`certifi>=2026.10.18`. A third: the regenerated reports were first written with
PowerShell's `Out-File -Encoding utf8`, which prepends a UTF-8 BOM and broke the
artifact tests; they are now written through `cmd` redirection, and the Bandit
command gained `-q` so `uvx`'s progress line no longer lands in the report. The
same pass replaced a narrowing `assert` in `app/tenants/registry.py` with an
explicit `RuntimeError` guard, so the shipped application is genuinely free of
Bandit findings instead of triaged as acceptable. A fourth: an independent
review of the finished change found two real defects — a download of a file
whose name contains non-latin-1 characters returned **500** (the header value
could not be encoded), and concurrent first uploads could race in the lazy
bucket creation and return a spurious **503**. Both are fixed (RFC 5987
`filename*` with an ASCII fallback; a lock-guarded, idempotent bucket create)
and covered by new tests.

**Verification.** The backend unit suite (374 tests), the frontend suite (183
tests), `ruff check`/`format --check`, ESLint, `tsc --noEmit`, and `vite build`
all passed. The migration applies, downgrades, and re-applies with zero
autogenerate drift. `make integration` passed all 17 workflows against the
compose PostgreSQL and the real MinIO, including the four attachment tests, and
the full `docker compose up --build --wait` stack came up healthy. `make
security` refreshed the Bandit and Trivy reports, and the triage in
`security/README.md` was updated to the new counts. The live stack round-tripped
a PDF (matching SHA-256), returned **200** for a resident download and **403**
for a resident upload, and downloaded a `factura año.pdf` attachment with the
correct `Content-Disposition`.

**CI follow-up.** The first GitHub Actions run exposed a startup race: the
Bitnami MinIO image's bootstrap server answered `/minio/health/live` before
bucket initialization completed, then shut down while the integration tests
were beginning. CI now waits for the entrypoint's `MinIO setup finished` log
marker before checking liveness, so it only accepts the final server.

**Follow-up verification.** The same Bitnami image became live after this
marker in a local startup check. The backend unit suite (374 tests), all 17
integration workflows (including the four bill-file workflows), and Ruff check
and format checks passed. The frontend portions of `make lint` and `make test`
could not run because the environment's npm shim reported `shim integrity
check failed`.

## Migration filename ordering

**Prompt.** "In this project I can see that alembic and alembic_control
migrations uses a hash in the file name... Can we prepend a date or something
to order it correctly? If it is a mess, simply apply for the new ones."

**Context.** `AGENTS.md`, both Alembic configuration files and migration
templates, migration history, and the migration instructions in
`backend/README.md`.

**Review.** Existing migration filenames do not provide reliable creation-date
ordering, and changing them is unnecessary risk. Both Alembic configs now
prefix newly generated filenames with `YYYYMMDD`; the revision IDs and
`down_revision` chains are unchanged. Documentation clarifies that the chain,
not filename order, controls execution.

**Verification.** `uv run python -m alembic -c alembic.ini history` and its
`alembic_control.ini` counterpart loaded both histories. Alembic's filename
generator produced `20261210_abcdef123456_test_migration.py` for both updated
configurations. Backend Ruff checks passed and `uv run python -m pytest`
passed all 374 tests. The `make` wrappers could not complete because of this
environment's Alembic/pytest shim path error and npm shim integrity error; the
Python module commands succeeded. No database or revision history was
modified.

## Manager assignment creation view

**Prompt.** "Great, start this task panel by panel and tell me after every
step to check it. I'll validate and commit every step after testing them."

**Context.** `AGENTS.md`, `docs/backlog.md`, the frontend route table and route
tests, manager assignment screen and tests, shared section/page components,
and English/Spanish translations.

**Review.** The manager assignment form was moved off the list page to a
manager-only `/manager/assignments/new` view. The list now links to that view;
the form provides a cancel link and returns to the list after successful
creation. Existing assignment creation, list, and removal behavior is
preserved. Tests cover the compact list, create-and-return flow, and route role
guard. No API or backend behavior changed.

**Verification.** The full frontend suite passed (186 tests across 24 files),
the full ESLint run passed, TypeScript checking passed, and the production Vite
build passed. The npm wrapper initially failed with a shim integrity error, so
the installed test, lint, type-check, and build binaries were run directly.

## Manager bill creation view

**Prompt.** "Great, start this task panel by panel and tell me after every
step to check it. I'll validate and commit every step after testing them."

**Context.** `AGENTS.md`, `docs/backlog.md`, the committed manager assignment
creation-view change, the frontend route table and tests, manager bill screen
and tests, shared section/page components, and English/Spanish translations.

**Review.** The bill creation form was moved off the manager bill list to a
manager-only `/manager/bills/new` view. The list links to that view; the form
has a cancel link and returns to the list after successful creation. Bill
listing, payment, and attachment behavior are preserved. Tests cover list
compactness, create-and-return, and role guarding. No API or backend behavior
changed.

**Verification.** The full frontend suite passed (189 tests across 24 files),
the full ESLint run passed, TypeScript checking passed, and the production Vite
build passed using the installed frontend binaries directly.

## Manager initiative creation view

**Prompt.** "Great, start this task panel by panel and tell me after every
step to check it. I'll validate and commit every step after testing them."

**Context.** `AGENTS.md`, `docs/backlog.md`, the committed assignment and bill
creation-view changes, the frontend route table and tests, manager initiative
screen and tests, and English/Spanish translations.

**Review.** The initiative creation form was moved off the manager initiative
list to a manager-only `/manager/initiatives/new` view. The list links to that
view, the form has a cancel link, and successful creation returns to the list.
Validation and scope selection behavior are preserved. Tests cover list
compactness, create-and-return, and role guarding. No API or backend behavior
changed.

**Verification.** The full frontend suite passed (192 tests across 24 files),
the full ESLint run passed, TypeScript checking passed, and the production Vite
build passed using the installed frontend binaries directly.

## Resident incidence creation view

**Prompt.** "Great, start this task panel by panel and tell me after every
step to check it. I'll validate and commit every step after testing them."

**Context.** `AGENTS.md`, `docs/backlog.md`, the committed manager creation-view
changes, the frontend route table and tests, resident incidence screen and API
types, and English/Spanish translations.

**Review.** The incidence report form was moved off the resident list to a
resident-only `/resident/incidences/new` view. The list links to that view; the
form has a cancel link and returns to the list after successful submission.
Incidence listing, comments, and status display are unchanged. Tests cover list
compactness, create-and-return, and role guarding. No API or backend behavior
changed.

**Verification.** The full frontend suite passed (196 tests across 25 files),
the full ESLint run passed, TypeScript checking passed, and the production Vite
build passed using the installed frontend binaries directly.

## Collapsed property tag creation

**Prompt.** "Great, start this task panel by panel and tell me after every
step to check it. I'll validate and commit every step after testing them."

**Context.** `AGENTS.md`, `docs/backlog.md`, the committed creation-view
changes, manager property tree component and tests, and existing tag API/UI
behavior.

**Review.** Tag creation in the manager property tree is now collapsed by
default using a native disclosure element. The existing tag form and API
behavior are unchanged when expanded; building and unit creation controls are
untouched. A focused test verifies the collapsed state and successful creation.

**Verification.** The full frontend suite passed (197 tests across 25 files),
the full ESLint run passed, TypeScript checking passed, and the production Vite
build passed using the installed frontend binaries directly.

## Resident property list filters (backlog task 25)

**Prompt.** "I need to plan a task to add search filters in all views. […]
Divide this task into one per view and create a plan to do it. Later on we will
implement them step by step (I'll validate and commit every step after checking
it)." Followed by "Good, continue" to start the first task.

**Context.** `AGENTS.md`, the new Phase F in `docs/backlog.md`, the resident
property screen and its API types, the existing `billFilter.ts` filter module
and its tests as the established pattern, and the English and Spanish
translation dictionaries.

**Review.** Task 25 adds a filter row to the resident "My properties" list: an
identifier search, a unit-type selector, an ownership selector, and a tag
selector, plus a match count and a "Clear filters" action. The list comes from
`GET /auth/me/units`, which is bounded by the resident's own assignments, so
every filter is applied in memory by a new pure module `unitFilter.ts` and no
request is repeated per keystroke. The tag selector only offers labels that
appear on the resident's own units, so a selection can never produce an empty
list. No API, backend, or `openapi.yaml` change was needed. During review, the
first test run counted the tag `<li>` elements as units; the assertion was
scoped to the unit rows and each row gained a `unit-{id}` test id.

**Verification.** The focused tests passed (24 tests across 2 files), the full
frontend suite passed (221 tests across 27 files), the full ESLint run passed,
TypeScript checking passed, and the production Vite build passed using the
installed frontend binaries directly.

## Resident bill list filters (backlog task 26)

**Prompt.** "continue" — the next task in the Phase F order agreed in the
planning turn.

**Context.** `AGENTS.md`, backlog task 26, the resident bill screen and its
existing status-tab filter, the bill router and its tests, the frontend bill
service, and the English and Spanish translation dictionaries.

**Review.** Task 26 keeps the status tabs with their per-status counts and adds
a description search, a property selector, a due-date range, and a sort order
(soonest due or highest amount). The status tabs stay in memory so their counts
always describe the rows on screen; the other filters travel to `GET /bills` as
new `q`, `due_from`, and `due_to` query parameters, and the sort is applied in
memory. The description search escapes `%` and `_` so a typed wildcard matches
itself, and the due-date bounds are inclusive. `openapi.yaml` was re-exported
with `make openapi` and the frontend client updated to match. During review, the
first due-date test asserted a single row while the inclusive lower bound
correctly matched two; the test was rewritten to place bills on, before, and
after each bound so inclusivity is actually proven.

**Verification.** The focused tests passed (32 tests across 2 files), the full
frontend suite passed (234 tests across 27 files), the full backend unit suite
passed (378 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Resident incidence list filters (backlog task 27)

**Prompt.** "continue" — the next task in the Phase F order agreed in the
planning turn.

**Context.** `AGENTS.md`, backlog task 27, the resident incidence screen, the
incidence router and its tests, the frontend maintenance service, and the
English and Spanish translation dictionaries.

**Review.** Task 27 adds a filter row to the resident "My incidences" list: a
text search over the title and description, a status selector, a property
selector, a creation-date range, and a sort order (newest or oldest first). The
text, status, and date filters travel to `GET /incidences` as new `q`,
`created_from`, and `created_to` query parameters; the property selector and the
sort are applied in memory. The text search escapes `%` and `_` so a typed
wildcard matches itself. `openapi.yaml` was re-exported with `make openapi` and
the frontend client updated to match.

During review, the creation-date bounds were first written as full timestamps.
That proved both fragile (the column is timezone-aware, so an exact-timestamp
round trip did not match) and wrong for the UI, which uses a date input. The
parameters were changed to calendar days with an inclusive upper bound compared
against the start of the following day, and the tests now spread rows over
consecutive days so inclusivity is proven rather than accidentally satisfied.

**Verification.** The focused tests passed (18 tests across 2 files), the full
frontend suite passed (250 tests across 28 files), the full backend unit suite
passed (383 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Resident initiative list filters (backlog task 28)

**Prompt.** "continue" — the next task in the Phase F order agreed in the
planning turn.

**Context.** `AGENTS.md`, backlog task 28, the resident open-initiatives screen
and its ballot tests, the governance router and its tests, the frontend
governance service, and the English and Spanish translation dictionaries.

**Review.** Task 28 adds a filter row to the resident "Open initiatives" list: a
text search over the title and description, a closing window (any, within a
week, within a month), and a sort order (closing soonest or latest). The text
search travels to `GET /initiatives` as a new `q` query parameter; the closing
window and the sort are applied in memory, because the resident screen only ever
holds the currently open initiatives. The text search escapes `%` and `_` so a
typed wildcard matches itself. `openapi.yaml` was re-exported with `make openapi`
and the frontend client updated to match.

During review, the first closing-window test used fixed calendar dates, which
would have started failing as the real clock moved past them; the fixtures now
derive their close dates from today. The shared `_create_initiative` test helper
also gained a `description` parameter, because its fixed description made every
initiative match a description search.

**Verification.** The focused tests passed (23 tests across 2 files), the full
frontend suite passed (269 tests across 29 files), the full backend unit suite
passed (387 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Manager property tree filters (backlog task 29)

**Prompt.** "continue" — the next task in the Phase F order agreed in the
planning turn.

**Context.** `AGENTS.md`, backlog task 29, the manager property tree component
and its tests, the frontend property service, and the English and Spanish
translation dictionaries.

**Review.** Task 29 keeps the existing community-name, unit-name, and unit-type
filters and adds a building-name search and a tag selector. The tag filter is
sent to `GET /units` as the existing `tag_id` parameter, so the tree only loads
the units that carry the tag; the building-name search is applied in memory
alongside the other name filters. A community or building with no matching child
is still hidden, and a "Clear filters" action appears once any filter is set. No
API change was needed, so `openapi.yaml` is untouched.

During review, three issues surfaced. The tag filter was not counted as a
unit-level filter, so a building whose only tagged unit was filtered out stayed
visible; it now hides like any other unit filter. The building-name filter did
not hide a community left with no matching building; it now does. And the
existing tag-creation test asserted on `#Accessible` by text, which the new tag
dropdown also renders, so the assertion was scoped to the tag list.

**Verification.** The focused tests passed (10 tests in the property tree file),
the full frontend suite passed (272 tests across 29 files), the full backend unit
suite passed (387 tests), Ruff check and format check passed, ESLint passed,
TypeScript checking passed, the production Vite build passed, and `openapi-check`
confirmed `openapi.yaml` still matches the backend schema.

## Manager assignment list filters (backlog task 30)

**Prompt.** "continue" — the next task in the Phase F order agreed in the
planning turn.

**Context.** `AGENTS.md`, backlog task 30, the manager assignments screen and
its tests, the assignments router and its tests, the frontend assignment
service, and the English and Spanish translation dictionaries.

**Review.** Task 30 adds a filter row to the manager assignments list: a text
search over the resident email and the unit identifier, an ownership selector,
and a community selector. The text and ownership filters travel to
`GET /assignments` as new `q` and `ownership_type` query parameters; the
community selector is applied in memory, because an assignment embeds its unit
(which carries a `building_id` but no community) and the endpoint has no
community parameter. The screen already loads the building list, so the
building-to-community map is derived from it. The text search escapes `%` and
`_` so a typed wildcard matches itself. `openapi.yaml` was re-exported with
`make openapi` and the frontend client updated to match.

During review, the test fixture grew a second assignment so the community filter
had something to exclude; that made the existing "Remove" button query ambiguous,
so it was scoped to the row under test.

**Verification.** The focused tests passed (15 tests across 2 files), the full
frontend suite passed (283 tests across 30 files), the full backend unit suite
passed (392 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Manager bill list filters (backlog task 31)

**Prompt.** "do all the pending tasks" — continue through the remaining Phase F
tasks without stopping for a commit between each.

**Context.** `AGENTS.md`, backlog task 31, the manager bills screen and its
tests, the bill router and its tests, the frontend bill service, and the English
and Spanish translation dictionaries.

**Review.** Task 31 adds a filter row to the manager bills list: a status
selector, a property selector, a description search, an amount range, and a
due-date range. Every filter travels to `GET /bills` as a query parameter — the
existing `status` and `unit_id` plus new `q`, `min_amount`, `max_amount`,
`due_from`, and `due_to` — because a manager's bill history grows without bound.
The amount bounds are passed through as the manager typed them and parsed into a
`Decimal` by the backend, so money never becomes a float; a half-typed value is
dropped rather than sent, so it cannot turn into a 422. `openapi.yaml` was
re-exported with `make openapi` and the frontend client updated to match.

**Verification.** The focused tests passed (17 tests across 2 files), the full
frontend suite passed (292 tests across 31 files), the full backend unit suite
passed (395 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Manager incidence list filters (backlog task 32)

**Prompt.** "do all the pending tasks" — continue through the remaining Phase F
tasks.

**Context.** `AGENTS.md`, backlog task 32, the manager incidence screen and its
tests, the shared incidence filter module added in task 27, and the English and
Spanish translation dictionaries.

**Review.** Task 32 replaces the manager's status buttons with the same filter
row the resident screen uses: a text search, a status selector, a unit selector,
a creation-date range, and a sort order. No backend change was needed, because
task 27 already added `q`, `created_from`, and `created_to` to `GET /incidences`
and the endpoint scopes the response by role. The filter module was therefore
moved from `pages/resident/` to `pages/` and shared by both screens, since the
filter set is identical and only the list's scope differs. The old status-button
test was rewritten for the selector, and the empty message now comes from the
shared match count rather than a per-status string.

**Verification.** The focused tests passed (26 tests across 3 files), the full
frontend suite passed (295 tests across 31 files), the full backend unit suite
passed (395 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` still matches the backend schema.

## Manager initiative list filters (backlog task 33)

**Prompt.** "do all the pending tasks" — continue through the remaining Phase F
tasks.

**Context.** `AGENTS.md`, backlog task 33, the manager initiatives screen and its
tests, the governance router and its tests, the frontend governance service, and
the English and Spanish translation dictionaries.

**Review.** Task 33 adds a filter row to the manager initiatives list: an
open/closed/all selector, a text search over the title and description, and a
scope filter over communities, buildings, unit types, and tags. The state and
text filters travel to `GET /initiatives` as the existing `is_open` plus the `q`
added in task 28; the scope filter is applied in memory against each initiative's
stored scope, because the endpoint has no scope parameter. No backend change was
needed, so `openapi.yaml` is untouched.

During review, the first scope implementation treated *any* empty scope key as
matching every value. That made the filter nearly useless — an initiative
restricted to one community says nothing about tags, so it matched every tag
filter. The rule was corrected to match only when the scope explicitly names the
value, or when the scope is *entirely* empty (which genuinely means "every
unit"). The tests were rewritten to pin both behaviours, including the case where
only the every-unit initiative survives.

**Verification.** The focused tests passed (20 tests across 2 files), the full
frontend suite passed (311 tests across 32 files), the full backend unit suite
passed (395 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` still matches the backend schema.

## Administrator user list filters (backlog task 34)

**Prompt.** "do all the pending tasks" — continue through the remaining Phase F
tasks.

**Context.** `AGENTS.md`, backlog task 34, the administrator users screen and its
tests, the users router and its tests, the frontend user service, and the English
and Spanish translation dictionaries.

**Review.** Task 34 keeps the existing role and status selectors and adds an
email search and a sort order (email, role, or newest first). The email search
travels to `GET /users` as a new `q` query parameter; the sort is applied in
memory. The search escapes `%` and `_` so a typed wildcard matches itself.
`openapi.yaml` was re-exported with `make openapi` and the frontend client
updated to match. The "newest first" order sorts by id descending, because the
API exposes no creation timestamp and ids are assigned in creation order; the
role order follows the navigation order (administrator, manager, resident).

**Verification.** The focused tests passed (17 tests across 2 files), the full
frontend suite passed (321 tests across 33 files), the full backend unit suite
passed (398 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` matches the backend schema.

## Administrator global overview filters (backlog task 35)

**Prompt.** "do all the pending tasks" — the last of the remaining Phase F tasks.

**Context.** `AGENTS.md`, backlog task 35, the administrator global overview
component and its tests, the frontend property service, and the English and
Spanish translation dictionaries.

**Review.** Task 35 adds a filter row to the administrator global overview: a
community-name search, a building-name search, a unit-identifier search, a
unit-type selector, and a tag selector. The administrator reads the whole firm
through `GET /communities`, `GET /buildings`, and `GET /units`, so every filter
is applied in memory while the tree is assembled — no API change was needed and
`openapi.yaml` is untouched. A community or building left with no matching child
is hidden, the match count reports the surviving units, and a "Clear filters"
action appears once any filter is set. The existing "No buildings." and
"No properties." notes are kept for the unfiltered case.

**Verification.** The focused tests passed (21 tests across 2 files), the full
frontend suite passed (339 tests across 34 files), the full backend unit suite
passed (398 tests), Ruff check and format check passed, ESLint passed, TypeScript
checking passed, the production Vite build passed, and `openapi-check` confirmed
`openapi.yaml` still matches the backend schema.

## Phase F summary

All eleven list views now have filters (backlog tasks 25 to 35). Five tasks were
frontend-only (25, 29, 32, 33, 35) and six added query parameters to an existing
list endpoint (26, 27, 28, 30, 31, 34), each re-exporting `openapi.yaml` with
`make openapi`. The recurring decisions were: filter in memory when the list is
bounded by the caller's own scope, filter server-side when it can grow without
bound; escape `%` and `_` in every text search so a typed wildcard matches
itself; keep sorts stable by breaking ties on a stable key; and hide a parent
branch once a child filter leaves it empty.

## Searchable resident and property pickers

**Prompt.** "In /manager/assignments/new in the resident assignation, it could
become a mess to select one email when a lot of residents start taking part in
the application. Can you improve this searching by email or name in the
selector or any other solution you find interesting to apply?"

**Context.** `AGENTS.md`, `docs/specs.md`, `docs/backlog.md`, the manager
assignment screen and its tests, the resident directory endpoint and its tests,
the identity model and schemas, the Alembic migration history, the demo seed
script, the shared frontend components, and the English/Spanish translations.

**Review.** The plain `<select>` pickers on the assignment form were replaced
with a dependency-free searchable typeahead (`frontend/src/components/Combobox.tsx`)
that follows the WAI-ARIA combobox pattern. The resident picker searches the
server through a new `?search=` filter on `GET /residents`, which matches the
email or the display name case-insensitively and escapes `LIKE` wildcards so a
literal `%` cannot widen the match; the property picker filters the loaded list
in the browser. Because the `users` table stored only an email, a nullable
`full_name` column was added (migration `7d1e4f2a9b56`) with the administrator
user form, the seed data, and every screen that shows a person updated to fall
back to the email when no name is set. `openapi.yaml` was re-exported. No
existing access rule changed: the directory still returns residents only.

**Verification.** The backend unit suite passed (381 tests), Ruff check and
format check passed, and the new migration applied, reverted, and re-applied
cleanly with `alembic check` reporting no model drift. The frontend suite passed
(213 tests across 26 files), ESLint passed, TypeScript checking passed, and the
production Vite build passed using the installed frontend binaries directly.

## Cascading community and building filter for unit pickers

**Prompt.** "When selecting units in Resident assignation and bill creation, we
directly filter the unit. I need to filter by community and block first. The
problem is if we have about 30 communities, there could be a lot of units, so we
would need a better filter."

**Context.** `AGENTS.md`, the manager assignment and bill screens with their
tests, the shared `Combobox`, the frontend property service and types, and the
English/Spanish translation dictionaries.

**Review.** Both creation forms loaded every unit in the manager's portfolio and
offered them in one control. A new `frontend/src/pages/manager/UnitPicker.tsx`
narrows the choice in three steps: a community select from `GET /communities`, a
building select from `GET /buildings?community_id=…` (disabled until a community
is chosen), and the existing unit combobox fed by `GET /units?building_id=…`, so
the browser never holds the whole property tree. Changing the community clears
the building and the unit, changing the building clears the unit, and the unit
control stays disabled until a building is selected, so a stale unit can never
be submitted. The backend already supported both query parameters, so no API
change was needed and `openapi.yaml` is untouched. Five translation keys were
added to both dictionaries.

**Verification.** The focused manager tests passed (21 tests across 2 files),
the full frontend suite passed (356 tests across 35 files), ESLint passed,
TypeScript checking passed, and the production Vite build passed.
