# Phase 3 closure + Phase 4A — Infrastructure Readiness Audit

**Date:** 2026-11-29 · **Mode:** strictly read-only · **Scope:** Vercel project `doctor-cards` (team `mustafa-aboalazm-s-projects`), repo `main` @ `d4db377`

Nothing was modified: no environment variables, secrets, databases, data or project settings were changed, and no secret value was retrieved (every project env var is of type `sensitive` and the API returned empty values). The only production requests were GETs to public pages and unauthenticated calls that the code rejects before doing any work.

---

## Phase 3 — Release verification: **closed**

| Check | Evidence | Result |
|---|---|---|
| Latest production deployment | `dpl_9dzQ64GkGNF1tm3XkV26LQQjGoJZ`, state `READY`, target `production` | ✅ |
| Built from the reviewed commit | `githubCommitSha d4db37753a97…` = "Merge pull request #5" on `main`; identical to local `main` HEAD | ✅ |
| Production alias | `doctor-cards-eight.vercel.app` is assigned to that deployment (also `doctor-cards-mustafa-aboalazm-s-projects.vercel.app`, `doctor-cards-git-main-…`) | ✅ |
| `GET /` | `200 text/html`, title "Doctor Cards \| لوحة الكروت" (login screen) | ✅ |
| `GET /api/cards` (no session) | `401` | ✅ matches contract |
| `GET /api/status` (no session) | `401` (admin-only, by design) | ✅ |
| `GET /c/<unknown token>` | `404` (real 404, not a soft page) | ✅ |
| `GET`/`POST /api/cron/scan-retention` (no auth, and with a wrong bearer) | `401` ×3 — rejected before any deletion code runs | ✅ |

Observation: the production alias carries an active **shareable protection-bypass link** (created 2026-11-29, expires ≈ 2026-12-01). Deployment Protection is "Standard" (`all_except_custom_domains`); the production alias still serves the public app normally.

---

## Phase 4A — Findings

Severity is about running with **real doctor data**. "Approval" = needs the owner's decision and/or access to an external account (Vercel, Neon) — nothing in that column was done.

### F1 · Retention cron can never authenticate — `CRON_SECRET` is not set · **Critical**
- **Current / evidence:** `vercel.json` schedules `/api/cron/scan-retention` daily at `0 3 * * *`. The route accepts only `Authorization: Bearer ${CRON_SECRET}` or an admin session, and is fail-closed when the secret is missing. The project's env var list (17 vars) contains **no `CRON_SECRET`** in any environment.
- **Actual risk:** every scheduled run is rejected with 401, so detailed scan events are **never deleted** in production. The product's stated 60-day retention is not being honoured, and the table grows unbounded on a 1 GB free database (F4).
- **Required change:** create `CRON_SECRET` (Production only), redeploy, confirm in Vercel → Cron Jobs, and confirm a `RETENTION_RUN` row in the activity log. Do this **after** the backup drill (F9) and the dry-run mode below.
- **Code follow-ups (no approval needed):** add a `?dryRun=1` mode that only counts rows older than 60 days (the route currently has no non-destructive mode); compare the bearer with `crypto.timingSafeEqual`.
- **Approval:** yes — Vercel env var + redeploy.

### F2 · No execution observability for the cron or the app · **High**
- **Current / evidence:** team is on the **Hobby** plan; runtime logs are retained for **1 hour** (a 7-day query was refused by the API). Log drains: **none**. The cron's audit insert is wrapped in `.catch(() => undefined)`, so a failed audit write is silent.
- **Actual risk:** there is no way to prove whether the 03:00 job ran, failed or was rejected; failures go unnoticed.
- **Required change:** treat `RETENTION_RUN` rows in `dc_audit` as the source of truth and expose "last successful retention run" in `/api/status` + the admin banner (stale > 36 h ⇒ warning). Add an external heartbeat/alert, or a log drain (Pro).
- **Approval:** code part no; plan/drain/alerting yes.

### F3 · Vercel Hobby plan for a commercial product · **High (business/compliance)**
- **Current / evidence:** account plan is Hobby (see F2). Vercel's Hobby tier is intended for personal, non-commercial use; Doctor Cards is a commercial service.
- **Actual risk:** terms-of-use exposure, 1-hour logs, no drains, best-effort cron timing.
- **Required change:** move the project to **Pro** before go-live.
- **Approval:** yes — billing decision.

### F4 · Database: Neon Free plan, connected by hand-copied env vars · **High**
- **Current / evidence:** Postgres provider is **Neon** via Vercel Marketplace, plan **Free** (1 GB storage per project, 100 CU-hours/month, scale-to-zero). The Neon integration is installed on the team but **not linked to this project** (`projects: []`); the project's Postgres vars (`POSTGRES_URL`, `DATABASE_URL`, `…_UNPOOLED`, `PG*`, `POSTGRES_*`) were added manually (`configurationId: null`). `src/lib/db.ts` uses `POSTGRES_URL || DATABASE_URL` with `pg.Pool({ max: 3 })`.
- **Actual risk:** storage ceiling (portraits are stored as data URIs up to 150 KB each, plus scans/audit), cold starts after idle, compute-hour cap; credentials rotated in Neon will **not** propagate to Vercel automatically.
- **Required change:** confirm which Neon project/branch backs Production; choose a paid Neon plan that matches the backup window in F9; either link the integration to the project or document manual credential rotation. Longer term, move portraits to object storage.
- **Approval:** yes — Neon console + billing.

### F5 · Database TLS certificate verification disabled · **Medium**
- **Current / evidence:** `db.ts` sets `ssl: { rejectUnauthorized: false }` for every non-localhost URL.
- **Actual risk:** the connection is encrypted but the server certificate is not verified (MITM is theoretically possible).
- **Required change:** verify certificates (Neon uses publicly trusted certs) — `ssl: true` / `sslmode=verify-full`, test on a Preview DB first.
- **Approval:** code PR only.

### F6 · Schema is created at runtime by the app user; no migrations · **Medium**
- **Current / evidence:** `store-pg.ts` runs 18 `CREATE TABLE / ALTER TABLE / CREATE INDEX` statements on the first query of each cold start; `DIRECT_URL` / `DATABASE_URL_UNPOOLED` are defined but unused.
- **Actual risk:** the runtime role must hold DDL privileges (no least privilege); concurrent cold starts can race DDL; no migration history or rollback.
- **Required change:** a one-off, versioned migration script run with the unpooled URL; the runtime role limited to DML.
- **Approval:** code PR; running it against Production needs approval.

### F7 · Preview is isolated only by the *absence* of configuration · **High**
- **Current / evidence:** all 17 env vars target **Production only**; Preview and Development have none. With no DB URL, `store.ts` falls back to the local JSON adapter; with no `AUTH_SECRET`/`ADMIN_PASSWORD`, login is disabled.
- **Actual risk:** today Preview **cannot** read or write production data ✅ — but Preview is also non-functional, so changes reach Production untested. If anyone later adds `DATABASE_URL` with "All Environments", Preview would point at production data.
- **Required change:** a dedicated Preview database (Neon branch or separate project) with **Preview-scoped** `POSTGRES_URL`, a distinct `AUTH_SECRET` and `ADMIN_PASSWORD`; fictional data only.
- **Approval:** yes — Neon + Vercel env vars.

### F8 · Silent fallback to the JSON file store when the DB URL is missing · **High**
- **Current / evidence:** `store.ts`: `const pg = databaseUrl() ? createPgStore(pgQuery) : null; const impl = pg ?? json;` — no environment guard.
- **Actual risk:** a missing or renamed DB variable in Production would make the app write to an ephemeral/read-only serverless filesystem instead of failing — data loss with only an admin-visible hint (`/api/status`).
- **Required change:** when `VERCEL_ENV` is `production` or `preview`, refuse to start the JSON adapter and fail loudly.
- **Approval:** code PR only.

### F9 · Backups and restore are unverified; restore depends on `AUTH_SECRET` · **Critical**
- **Current / evidence:** no backup/PITR configuration is visible from Vercel (it lives in the Neon console); the repo has **no restore runbook**, and `docs/audit-remediation.md` lists the restore drill as an open ops item. Activation PINs are AES-256-GCM encrypted with a key derived from `AUTH_SECRET`.
- **Actual risk:** the recoverable window is unknown (Free-plan history is short — confirm in Neon); a restore has never been proven; a restored database is only fully usable with the **same** `AUTH_SECRET` (otherwise every unclaimed card's PIN is unreadable and must be regenerated).
- **Required change:** set a restore window that matches policy (e.g., 7–30 days); run a drill: restore to a scratch branch at a timestamp → verify row counts and integrity of `dc_cards`, `dc_consent_events`, `dc_audit`, `dc_admins`, `dc_print_jobs` → write `docs/runbooks/restore.md`. Keep an escrowed copy of `AUTH_SECRET` in a password manager.
- **Approval:** yes — Neon console.

### F10 · Secrets and integrations hygiene · **Low–Medium**
- **Evidence:** `AUTH_SECRET`, `ADMIN_PASSWORD` and all DB vars are `sensitive`, Production-only ✅. A third-party integration (`autonoma-ai`) has **pending** scope requests for read-write project env vars and deployments. Upstash is installed but unused.
- **Required change:** do not grant the pending env-var/deployment scopes unless that integration is actually needed. Optional: use Upstash Redis for a distributed login/claim throttle (current throttles are per-instance memory).
- **Approval:** yes for anything touching integrations.

### F11 · Active protection-bypass link on the production alias · **Low**
- **Evidence:** shareable bypass on `doctor-cards-eight.vercel.app`, expires ≈ 2026-12-01.
- **Required change:** revoke it if it is not intentionally shared.
- **Approval:** yes.

---

## Cross-check: earlier product audit P0 list vs current `main`

The earlier product audit was written before PRs #4 and #5. Status today:

| P0 item | Status on `main` (`d4db377`) |
|---|---|
| Secure claim (PIN, lockout) | **Done in code** — 6-digit PIN, encrypted at rest, per-card lockout |
| Consent records | **Done in code** — append-only `dc_consent_events` |
| Admin identity (accounts, roles, audit) | **Done in code** — `dc_admins`, OWNER/OPERATOR, `dc_audit` |
| Lifecycle separation | **Done in code** — `profile_status`, `print_status`, card `status`, revoke |
| Scheduled retention | Code done — **not operational** (F1, F2) |
| Production readiness (DB, backups, Preview) | **Open** (F4–F9) |
| Physical print validation | **Open** — needs a paper proof (90 × 55 mm, bleed, duplex, QR scan) |

UX items from that audit (wizard, pagination, inactive nav entries, etc.) were not re-verified in this infrastructure audit.

---

## Proposed implementation sequence

| Step | What | Who / approval | Exit criterion |
|---|---|---|---|
| 0 | Decide plans: Vercel **Pro**; Neon plan with the required restore window | Owner (billing) | Plans active |
| 1 | **Code PR (no infra access):** fail-closed persistence guard (F8), TLS verification (F5), `timingSafeEqual` + `?dryRun=1` for retention (F1), "last retention run" in `/api/status` (F2), versioned migration script — not executed (F6) | Agent → PR review | Tests green; PR merged |
| 2 | **Preview isolation:** Neon branch/project for Preview; Preview-scoped `POSTGRES_URL`, `AUTH_SECRET`, `ADMIN_PASSWORD` | Owner approval (Neon + Vercel env) | A Preview deployment reports `persistence: postgres` against a non-production database; Production untouched |
| 3 | **Backup & restore drill:** set restore window; restore Production to a scratch branch; verify counts/integrity; escrow `AUTH_SECRET`; write the runbook | Owner (Neon console) | Documented, successful restore |
| 4 | **Cron:** add `CRON_SECRET` (Production), redeploy; run `?dryRun=1` with the secret; then one real run | Owner approval | Unauthorized → 401 (already verified); authorized dry run returns counts; real run writes `RETENTION_RUN` |
| 5 | **Monitoring:** daily check of `RETENTION_RUN`, stale-run warning in the admin banner, external heartbeat or log drain | Agent (code) + owner (alerting) | An alert fires when a run is missed |
| 6 | Hygiene: revoke the bypass link (F11); review pending integration scopes (F10) | Owner | Done |

Every Production, secret or database change in steps 0 and 2–6 stays blocked until the owner explicitly approves it.

---

## Step 1 — delivered (code only, branch `ops/phase-4-step1-hardening`)

| Finding | Change | Behaviour after merge |
|---|---|---|
| F8 | `src/lib/persistence-mode.ts` + `store.ts`: on a Vercel deployment (`VERCEL_ENV` production/preview) without a DB URL the JSON adapter is refused; every store call throws `PERSISTENCE_NOT_CONFIGURED`. The topbar chip/banner show "قاعدة البيانات غير مضبوطة". | Production unchanged (it has a DB). Preview deployments now fail loudly instead of pretending to save. Local dev/tests unchanged. |
| F1 | `src/lib/cron-auth.ts` (SHA-256 + `timingSafeEqual`, fail-closed). Retention route: `?dryRun=1` counts without deleting; real runs report the deleted count. | Same 401s as today until `CRON_SECRET` exists. |
| F2 | Durable run records: `dc_retention_runs` (migration 2) / `retentionRuns` (JSON), `STARTED → SUCCEEDED / FAILED` with run id, trigger, timestamps, duration, affected rows and error. `src/lib/retention.ts#runRetention` writes STARTED before any work (no record ⇒ nothing deleted), and a result that cannot be recorded answers 500; runs left STARTED > 15 min are reported as stuck. Audit entries (`RETENTION_RUN` / `_DRY_RUN` / `_FAILED`) are auxiliary — write failures are logged and returned as `auditRecorded: false`, never swallowed. One structured JSON log line per run carries the run id. `/api/status` reads the run records (`lastRunAt`, `lastFailureAt`, `lastFailureKind`, `stale > 36 h`, `unavailable`). | Production will immediately show "حذف سجلات المسح المجدول لا يعمل" (true today). |
| F5 | `src/lib/pg-ssl.ts#pgConnectionConfig`: for remote hosts, URL parameters that disable or weaken verification (`sslmode=disable/allow/prefer/no-verify`, `ssl=0/false`, `uselibpqcompat`, `sslrootcert`, `sslcert`, `sslkey`, `sslpassword`) are refused with `INSECURE_DATABASE_TLS`; accepted TLS params (`sslmode=require/verify-ca/verify-full`, `ssl=true`) are stripped and `ssl: { rejectUnauthorized: true }` is set in code, so verify-full (chain + hostname) cannot be overridden by the URL. Tests assert the **effective** `pg` connection parameters. Local hosts: no TLS. | Neon URLs (`sslmode=require&channel_binding=require`) keep working with full verification. A URL with an insecure override now fails closed. |
| F6 | Explicit, append-only migrations (`MIGRATIONS` in `store-pg.ts`): 1 `baseline`, 2 `retention_runs`. `applySchema(transaction)` runs in ONE transaction on ONE connection (`db.ts#pgTransaction` checks a client out of the pool; the CLI uses its client): it takes `pg_advisory_xact_lock` **first**, only then reads `dc_schema_migrations`, refuses unknown future versions (`SCHEMA_AHEAD`) and non-contiguous histories (`MIGRATION_HISTORY_INVALID`), applies the pending migrations and inserts their version rows — all committed or rolled back together. A migrator that waited on the lock re-reads the history and finds nothing to do, so even non-idempotent migrations execute exactly once. The lifecycle backfill (`ACTIVE` + consented ⇒ `PUBLISHED`) now runs only in the transaction that first adds `profile_status`. `npm run db:migrate` (dry run lists applied/pending read-only; `--apply` executes; refuses insecure TLS URLs; never prints the URL); `engines.node >= 22.18` + a runtime check (Node type stripping). `DC_SKIP_RUNTIME_SCHEMA=1` stops runtime DDL. | Default unchanged (runtime still self-provisions, now through the same migration runner — first cold start records versions 1–2 and creates `dc_retention_runs`). Nothing was run against any real database. |

**Pre-existing bug fixed by the F6 work:** the old runtime schema re-ran `UPDATE dc_cards SET profile_status='PUBLISHED' WHERE status='ACTIVE' AND consent_profile AND profile_status='DRAFT'` on **every cold start**, so a draft saved with profile consent but not published would become public after the next cold start (since PR #4). The owner should review Production for cards that were published without an explicit publish action (compare `PROFILE_PUBLISHED` / publish-on-create audit entries with currently `PUBLISHED` cards) — a read-only check that needs owner access.

Tests: `scripts/ops-hardening-test.mjs` — persistence guard; cron auth; TLS policy on the effective `pg` config; migrations on a fresh DB, a pre-lifecycle legacy DB, and a runtime-DDL-era DB (DRAFT / UNPUBLISHED preserved, re-runs are no-ops, a failing migration leaves no partial DDL or version row); run records and every failure path (audit down, delete down, delete + record down, result not recordable, start not recordable, stuck); `npm run db:migrate` end-to-end through the real `pg` driver over `@electric-sql/pglite-socket` (missing URL, insecure URL refused, dry run changes nothing, apply, re-apply no-op). Smoke (dev and production build) runs the server with a throwaway `CRON_SECRET`: missing / wrong / longer / scheme-less bearer → 401; valid bearer dry run counts a seeded expired scan without deleting it; valid bearer real run deletes it and records a `SUCCEEDED` cron run.

Concurrency: `scripts/pg-concurrency-test.mjs` races 6 independent PostgreSQL sessions (distinct backend PIDs) on a fresh schema — first with deliberately non-idempotent migrations (`CREATE TABLE` without `IF NOT EXISTS` + an `INSERT`; the probe row count must be 1), then with the real migrations. It needs a real server (`TEST_DATABASE_URL`, localhost only): GitHub Actions provides a `postgres:17` service; it was also run locally against PostgreSQL 17.9, and a mutation that reads the history before taking the lock makes it fail. CI (`.github/workflows/ci.yml`, Node 22.18 = `engines` minimum): `npm ci` → `npm run lint` → `npm test` (all suites incl. PG store + PG concurrency) → `npm run build`, with no repository secrets.

Remaining limitation: the "`CRON_SECRET` not configured → 401" case is covered by unit tests and the existing no-credentials smoke call, not by a second server process without the secret.

### Operator commands for later steps (each needs owner approval)
- Schema (Step 2/3): `DATABASE_URL_UNPOOLED=… npm run db:migrate` (review the masked target and the pending list), then `npm run db:migrate -- --apply` — on the Preview DB first; afterwards set `DC_SKIP_RUNTIME_SCHEMA=1` for that environment.
- Retention (Step 4): with `CRON_SECRET` set, `GET /api/cron/scan-retention?dryRun=1` with `Authorization: Bearer <secret>` (or as a signed-in admin) → expect `{ dryRun: true, wouldDelete: n, runId }`; then one real run → a `SUCCEEDED` row in `dc_retention_runs` with the deleted count; the overview warning clears.
