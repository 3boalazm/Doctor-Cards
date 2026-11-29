# Audit Remediation — Status of Every Audit Finding

This document tracks how each item in the Doctor Cards full product & UX audit was handled on this branch. Status keys: **Done** (implemented and verified here), **Ops** (implemented in code; final proof requires a production/staging environment or physical supplier), **Deferred** (deliberately out of scope; see notes).

Baseline before this branch: live MVP with admin QR/card management, public profile, print proof, monthly scan aggregates — but a claim flow gated only by QR possession, checkbox-only consent, a shared admin password, a single card status enum, and no reliable production retention.

## P0 — قبل التشغيل الحقيقي

| # | Audit item | Status | What changed |
|---|---|---|---|
| 1 | **Secure Claim:** QR token is the only proof of ownership | **Done** | Blank cards now carry a 6-digit activation PIN (`dc_cards.claim_pin`, AES-256-GCM encrypted at rest, key derived from `AUTH_SECRET`). Claim requires the PIN; per-card lockout after 8 failures (15 minutes) plus a per-IP throttle on the claim route. PIN is displayed exactly once (bulk-generate response + CSV download, or per-card "regenerate" action) and is rendered on the print proof for blanks so it can be physically delivered. Claim of a card without a configured PIN is refused — an admin must regenerate one. |
| 2 | **Consent records with timestamp, actor, scope, text version, withdrawal** | **Done** | New append-only ledger `dc_consent_events` (kind PROFILE/PHOTO, action GRANT/WITHDRAW, source, actor, `CONSENT_TEXT_VERSION`, timestamp). Written on create, edit, claim, publish-toggle, and revocation flows. `?mode=consents` admin endpoint exposes the ledger per card. Withdrawing profile consent automatically unpublishes the profile (verified). Revoke keeps the ledger as evidence. |
| 3 | **Admin identity: individual accounts, roles, audit log** | **Done** | `dc_admins` table (scrypt-hashed passwords, `OWNER` / `OPERATOR` roles, deactivation without deletion). First login bootstraps `admin` from `ADMIN_PASSWORD`; afterwards individual accounts (managed from the "المستخدمون" view, OWNER-only) sign in with username + password. Sessions carry identity; `dc_audit` records every mutation (create/update/publish/suspend/revoke/distribute/print/login/import/export/retention/user-management) with actor, action, card, and detail. Visible in "سجل النشاط". Successful/failed logins are audited. |
| 4 | **Lifecycle separation: profile vs card vs print vs distribution** | **Done** | `profile_status` (DRAFT / PUBLISHED / UNPUBLISHED) governs public visibility; `print_status` (NOT_PRINTED / READY_FOR_PRINT / PRINTED) governs the print lifecycle; `status` is now card-lifecycle only and gained a terminal `REVOKED` (profile hidden, irreversible, consent ledger retained). Publishing is explicit and requires consent; distribution stays a separate recorded field plus audit events; print runs are recorded in `dc_print_jobs` (actor, sheet, bleed, crop marks, card list) and mark cards PRINTED. |
| 5 | **Scheduled retention (60-day deletion) with monitoring** | **Done + Ops** | New route `/api/cron/scan-retention` (GET/POST) guarded by `Authorization: Bearer ${CRON_SECRET}` or an admin session; wired into `vercel.json` crons (daily 03:00 UTC); records a `RETENTION_RUN` audit entry. The in-process dev timer remains dev-only. **Ops:** verify the cron actually fires in Vercel (Dashboard → Cron Jobs) and alert on non-2xx; keep monthly aggregates untouched (by design). |
| 6 | **Production readiness: Postgres proof, backups, preview/prod separation** | **Ops + partial Done** | `/api/status` reports `persistence: postgres\|local-json`, `nodeEnv`, `cronConfigured` — shown as the topbar environment chip and the banner. List API no longer ships portrait bytes (hasPortrait flag instead). **Ops checklist below.** Not verifiable from inside the repo: actual managed Postgres, backup/restore drill, preview/prod credential split. |
| 7 | **Physical print validation (trim, bleed, duplex, color, QR readability)** | **Ops** | Print sheet/bleed/crop-mark math remains as before (tested). Now also: print runs are audited and mark cards PRINTED; the proof shows activation PINs for blanks. **Ops:** approve a physical proof with the chosen supplier before any production run — see checklist below. |

## Post-merge hardening (review findings after PR #4)

Verified on a production build (port 3100, synthetic data, then discarded). All items below are implemented and test-covered.

| Finding | Severity | Resolution |
|---|---|---|
| Disabled admin kept a valid session for up to 12h | High | Session verification now re-checks the account against the store on every request (`isAdminActive`). A disabled or missing admin is denied immediately — verified live (200 → disable → 401). Covered in `npm test` (smoke) and `pg-store-test`. |
| PIN lockout read-modify-write race | High | Claim failure increment + conditional 15-minute lockout now happen in a single atomic `UPDATE ... CASE WHEN ... RETURNING` in PostgreSQL. PG test fires a 10-way concurrent wrong-PIN burst and asserts the card locks (correct PIN then refused). |
| Print marked PRINTED before the print dialog | Medium | Print runs now create a `PRINT_INITIATED` job and set the card to `READY_FOR_PRINT`. `PRINTED` requires a separate explicit admin confirmation (print page asks after `window.print()`, or `PATCH action=confirm-printed`), which also closes the initiating job. Confirmation only applies to cards currently `READY_FOR_PRINT` — arbitrary cards are skipped. `dc_print_jobs.status` column added (idempotent migration). |
| Scan counter inflated by page renders | Medium | `getUnclaimedCard()` is now read-only; scan accounting happens exactly once per public API request via `recordScan()`. `generateMetadata()` and page renders record nothing. Verified live: server render of `/c/<token>` = 0 scans; each API fetch = +1. |
| CSV formula injection | Medium | Export cells whose text begins (after whitespace) with `=`, `+`, `-`, `@` are prefixed with an apostrophe. Verified with a `=CMD()` doctor name in export. |
| Production print reachable for suspended / unpublished / draft cards | — | `getCardForPrint()` now only returns UNCLAIMED blanks (activation PIN on the card) or ACTIVE cards with a PUBLISHED profile. Suspended, draft, unpublished and revoked cards are refused (404, Arabic explanation in the admin UI). Verified live for suspended and revoked. |
| Print job sheet casing mismatch (`A4` vs `a4`) | — | `/api/print-jobs` normalizes case. |

Notes on what this does **not** change: server-side pagination is still client-side over the full list (acceptable at current data volumes; tracked as follow-up), and in-memory login throttling is still per-instance (use Vercel Firewall / WAF for production).

## P1 — تحسين تجربة التشغيل

| # | Audit item | Status | What changed |
|---|---|---|---|
| Wizard with preview before publish | **Done** | Add-doctor flow is now a 4-step wizard (الأساسية → التواصل والمكان → الخدمات والحجز → المراجعة والنشر): step 4 shows a full summary, both consent checkboxes with the recorded text version, and an explicit "نشر الآن / حفظ كمسودة" choice (edit mode: "نشر عند الحفظ" for drafts). |
| Enable navigation or hide unimplemented sections | **Done** | Dead nav (استوديو الطباعة "قريبًا", القوالب والإصدارات, fake notifications bell) removed. Working views: نظرة عامة / التحليلات / سجل النشاط / (المستخدمون for OWNER). ⌘K now focuses search; the `⌘ K` hint is real. Sidebar user footer shows the signed-in identity + role. |
| Real pagination + wider search + advanced filters | **Done** | Table paginates (12/page, prev/next, "صفحة N / M"), search covers name ar/en, specialty, phone, WhatsApp, email, clinic address, serial (multi-term AND), and there is a distribution-status filter alongside status/edition. |
| Analytics dashboard | **Done** | `/api/analytics` + "التحليلات" view: totals, scans this month (UTC), 12-month comparison bars, top-5 cards by scans, status breakdown. Read-only aggregates of existing monthly data; no visitor identity (unchanged decision). |
| CSV import + bulk actions | **Done (import)** | `/api/import` accepts CSV (UTF-8, English or Arabic headers), max 100 rows, creates **unpublished DRAFT** cards with an audit trail (`CARDS_IMPORTED`) — never implicit consent/publish. Export gained `profile_status`/`print_status` columns and is audited. Bulk regenerate/print actions remain on blanks. |
| Complete the bilingual content | **Deferred** | UI language toggle is unchanged; specialty/bio/address remain single-language inputs. Needs a product/content decision + per-field language model before schema change. |
| Doctor self-service edit link / account | **Deferred** | Deliberate product decision (P0 foundation: admin-only editing in v1). Reopen as a separate, reviewed workstream (magic-link + consent re-verification), not a patch. |

## P2 — توسيع المنتج

Batch mixed-card imposition, template management/versioning, multi-branch clinics, social links, detailed delivery log, operational reports, feedback/support workflow: **Deferred by design** (audit P2). Print jobs and the distribution audit events are the hooks those features will build on.

## Smaller code-level findings

| Finding | Status | Detail |
|---|---|---|
| List response carries full card rows incl. portrait bytes | **Done** | List API omits `portrait_data` (flag only); edit form fetches `?mode=admin` for the full row on demand. |
| 401 after session expiry crashes list into "array" state | **Done** | `load()` checks 401 and drops to the login screen. |
| Login throttle per instance only | **Partial** | Still in-memory per instance (documented). Claims additionally have the DB-backed per-card lockout. Add platform WAF/rate limiting for production (Vercel Firewall) — Ops. |
| `instrumentation.ts` retention timer disabled in prod | **Done** | Replaced by Vercel cron; dev-only timer retained with pointer comment. |
| Fake environment banner ("بيئة تجريبية", "محفوظة محليًا") | **Done** | Banner reflects `/api/status` (PostgreSQL / local JSON) and cron configuration. |
| No revoke / archive path | **Done** | Terminal `REVOKED` status + profile unpublish + audit; no hard delete (intentional, preserves evidence). |
| Draft name leaked in public page `<title>`/metadata | **Done** | `/c/[token]` metadata now follows the same visibility rules as the public API, and the page hard-404s server-side for non-public cards (previously a 200 shell with the name in streamed `<title>`). |
| No profile/print separation | **Done** | See lifecycle row above. |
| 409 claim race | **Done** | Claim uses conditional `UPDATE … WHERE status='UNCLAIMED'` (PG) / mutex + recheck (JSON); verified one-time. |
| Serial uniqueness under repeated deploys | **Done** | PG uses `dc_serial_seq` (monotonic); JSON dev store allocates per-prefix max+1. |

## Ops checklist (outside the repo)

1. **Postgres:** provision separate Production and Preview databases; set `POSTGRES_URL` (pooled) per environment; verify schema init privileges (first cold start creates tables; use DIRECT_URL + a one-off migration or grant CREATE on schema). Confirm `dc_serial_seq` uniqueness under concurrent bulk generation with a staging load test.
2. **Backups:** enable automated backups (e.g., 7–30 days PITR) on the production database; run and document a restore drill to a scratch database; confirm `dc_consent_events` and `dc_audit` restore intact.
3. **Retention cron:** Deploy with `CRON_SECRET` set; check Vercel → Cron Jobs shows `/api/cron/scan-retention` running daily 03:00; verify a `RETENTION_RUN` row in the activity log; alert (e.g., Vercel Log Drain or uptime monitor) on 4xx/5xx from the route.
4. **Secrets:** rotate `ADMIN_PASSWORD`, `AUTH_SECRET`, `CRON_SECRET` on schedule; `AUTH_SECRET` rotation invalidates existing sessions **and** makes stored activation PINs unreadable (PINs must be regenerated on secret rotation — do it with admin action "إعادة توليد كود التفعيل" per blank card, or ship with a stable dedicated `CLAIM_PIN_SECRET` if rotation is frequent).
5. **Preview hygiene:** never point Preview at production data; print proof hostnames are unstable — do not print QR cards from a Preview deployment; use the production domain.
6. **Physical print approval:** single-card and sheet (A4/A5) proofs on the actual supplier paper/stock; verify duplex flip direction and 8-up alignment; QR readability after lamination/cutting at arm's length (EC level Q); color check front (navy #0B1622) and back; sign off the supplier proof before bulk runs.
7. **Devices:** test the public profile + vCard + claim flow with real Egyptian Android devices on 3G/4G; verify `Africa/Cairo` open/closed logic against shop hours.
8. **Monitoring:** uptime check on `/` and one known-good public profile (expect 200) and on a suspended card (expect the "unavailable" state); alert on elevated 5xx in `/api/cards/*`.
9. **Policy:** review consent wording (`CONSENT_TEXT`, version `2026-11-consent-v1`) with stakeholders before collecting real approvals; define who may revoke and the offboarding playbook for a doctor who withdraws.

## Known limitations stated honestly

- No SMS/OTP delivery — the activation PIN travels with the physical card; leakage of an undelivered card's PIN is mitigated by handing it over sealed or regenerating before handover.
- Scan analytics remain request counts (anyone opening the QR), not unique humans; no conversion/booking attribution yet. Counting is single-point via the public API route (page renders record nothing).
- `dc_audit` writes are sequential, not transactional with the business mutation (a crash between the two can lose the audit line); closing that needs an explicit transaction boundary in the store layer.
- JSON dev adapter is not for production; it exists so `npm run dev` and the test-suite need no database.
- In-memory login throttle resets on deploy/restart; DB lockout exists for card claims, and admin sessions of disabled accounts are invalidated immediately (re-checked per request) — but the throttle itself is per-instance.
