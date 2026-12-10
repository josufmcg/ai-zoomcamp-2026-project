# Security and audit artifacts

This directory holds the deterministic security scans for EFINGES and the
triage of their results (backlog task 21). The reports are snapshots: they are
committed so a reviewer can see exactly what the scanners found at the time of
the scan, and every one of them can be reproduced with the commands below.

The review side of the audit lives next to this directory: the pull-request
checklist is `.github/pull_request_template.md`, and `docs/pr_audits/` holds
completed examples of it applied to real tasks. One of those examples (task 8)
is the review that caught the resident-scoping data leak — the same class of
defect Bandit cannot see, which is why the review checklist and the static
scans exist together.

| File | What it is |
| --- | --- |
| `bandit-report.txt` | Static analysis of the backend Python code (Bandit). |
| `trivy-backend.txt` | Vulnerability scan of the backend Docker image (`Dockerfile.backend`). |
| `trivy-frontend.txt` | Vulnerability scan of the frontend Docker image (`Dockerfile.frontend`). |
| `trivy-report.tpl` | The Trivy template used to render the two image reports. |

## Reproducing the scans

Bandit runs ad hoc through `uvx`, so it is not a project dependency:

```bash
cd backend
uvx bandit -q -r app scripts alembic --exclude alembic/versions -f txt
```

Trivy is a separate binary. Install it (or use the official container image)
and render the reports with the committed template, which emits a stable,
tab-separated line per finding instead of Trivy's terminal-width-dependent
table:

```bash
make up                                  # build the efinges-backend/frontend images
trivy image --scanners vuln --format template \
    --template '@security/trivy-report.tpl' efinges-backend:local
trivy image --scanners vuln --format template \
    --template '@security/trivy-report.tpl' efinges-frontend:local
```

The `make security` target runs both scanners and rewrites all three reports.

## Bandit triage (backend Python)

Result: **0 High, 0 Medium, 28 Low**. All 28 findings are in the developer
tooling under `backend/scripts/`; the shipped application code under
`backend/app/` produces **no** findings. Because the findings are confined to
scripts that only run locally, none of them are reachable from the API.

| Test | Count | Files | Severity | Assessment |
| --- | --- | --- | --- | --- |
| B101 `assert_used` | 20 | `scripts/e2e_smoke.py`, `scripts/scope_audit.py` | Low | Expected. The scripts are throwaway verification harnesses where `assert` is the intended way to fail them. `python -O` is not used anywhere. |
| B105 / B106 hard-coded password | 5 | `scripts/e2e_smoke.py`, `scripts/scope_audit.py`, `scripts/seed_demo.py` | Low | Test-only credentials (`password123`, the demo password, throwaway 32-byte `secret_key` values) for accounts that exist only in the disposable verification run or the demo seed. They are not real secrets and never reach a deployed environment. |
| B404 `import_subprocess` | 1 | `scripts/check_staged_secrets.py` | Low | Required: the pre-commit hook reads `git diff --cached`. |
| B603 / B607 subprocess call | 2 | `scripts/check_staged_secrets.py` | Low | `git` is invoked with a fixed argument list and `shell=False`; there is no untrusted input. B607 flags the bare `git` name. |

No action items: the scan of the code that actually ships is clean, and the
remaining findings are inherent to local developer scripts.

The one `app/` finding that used to appear here was a narrowing `assert` in
`backend/app/tenants/registry.py`. It is now an explicit `RuntimeError` guard,
so the shipped application is genuinely free of Bandit findings rather than
merely triaged as acceptable.

## Trivy triage (container images)

Both images are built from official base images (`python:3.12-slim` and
`nginx:1.27-alpine`). The great majority of the findings are operating-system
packages that ship inside those base images, not code from this repository.
The EFINGES application layers add no vulnerabilities of their own.

### Backend image — 252 findings (0 Critical, 56 High, 88 Medium, 90 Low, 18 Unknown)

The High findings are almost entirely the `util-linux` family
(`util-linux`, `mount`, `login`, `libuuid1`, `libsmartcols1`, `libmount1`,
`liblastlog2-2`, `libblkid1`, `bsdutils`), `perl-base`, and the OpenSSL and
glibc packages pulled in transitively by the Debian slim base image. At the time
of the scan the vulnerability database listed **no fixed version** for 47 of the
56 High findings, so there is nothing to upgrade to yet.

The one Python-level finding that mattered was a **Critical** in `certifi`
(`CVE-2026-144304`, a removed root certificate), reached transitively through
`requests` → `opentelemetry-exporter-http-transport`. It is cleared by pinning
`certifi>=2026.10.18` in `backend/pyproject.toml`, which is why the report now
shows **0 Critical**. The remaining Python findings are `pip` (present only
because the base image ships it) and `opentelemetry-api`.

### Frontend image — 33 findings (0 Critical, 13 High, 11 Medium, 9 Low)

The findings are in the Alpine base image and its runtime libraries
(`libxml2`, `libssl3`/`libcrypto3`, `busybox`, `zlib`). Every High finding has a
published fix, so rebuilding on a refreshed base image clears them. The two
Critical OpenSSL findings from the previous scan are already gone: the base
image moved from Alpine 3.21.3 to 3.24.4, which is exactly the remediation the
earlier triage called for.

### Why the counts look high

- Both base images carry a full OS userland that the application never
  exercises. The frontend image, for example, contains `libxml2` and image
  libraries that a static file server (nginx) does not use at runtime.
- The scan runs against the local base image digest; pinning to a fresh digest
  picks up the base image's own security updates.
- The counts move between scans because the base images and the vulnerability
  database both change. The frontend count fell from 161 to 33 between the two
  committed reports purely from a base-image refresh.

### Remediation

1. Rebuild both images periodically (`make up` already does `--build`) so the
   base images pick up upstream fixes. This alone resolved the Critical OpenSSL
   findings in the frontend image.
2. Keep direct pins on transitive dependencies that carry a Critical finding
   with a published fix (as done for `certifi`), so the fix survives the next
   `uv lock`.
3. For a hardened deployment, move to a distroless/static base image for the
   backend, or switch the frontend from `nginx:alpine` to
   `nginx:alpine-slim`/`caddy`, to shrink the unused OS surface.
4. Re-run `make security` after any base-image change and refresh the committed
   reports so the diff records the improvement.

## Scope and limitations

- Bandit is a static analyzer: it cannot see data-flow reachability, and these
  reports are a snapshot of one revision.
- Trivy reports the OS and language packages inside the images; the EFINGES
  application's own dependencies (FastAPI, SQLAlchemy, React, Vite) are part of
  that scan, and none of them appear in the High or Critical findings.
- The scans target the local images and the vulnerability database at scan
  time. Re-running later may legitimately produce different numbers, which is
  why the scan command is documented next to every report.
