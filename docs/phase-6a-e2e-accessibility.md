# Phase 6A — Browser E2E, Accessibility & RTL quality

Branch `qa/phase-6a-e2e-a11y`, based on `main` (independent of PR #6). Playwright drives the **production build**
on localhost against an isolated store; nothing here touches Production, the Preview database, Vercel or secrets.

## How to run

```bash
npm run test:e2e                        # next build + playwright test (JSON store in test-results/e2e-data)
E2E_DATABASE_URL=postgres://…@127.0.0.1:5432/db npx playwright test   # against a LOCAL throwaway PostgreSQL
E2E_BROWSER_CHANNEL=msedge npx playwright test                        # reuse an installed browser locally
npx playwright show-report                                            # HTML report; traces/screenshots on failure
```

- `E2E_DATABASE_URL` must be localhost **and** use the dedicated database name `doctor_cards_e2e` (enforced in
  `tests/e2e/support/env.ts`, proven by `db-guard.spec.ts`); the fixture re-checks `current_database()` and truncates every
  `dc_*` table except `dc_schema_migrations` (schema history from versioned migrations is never wiped). Without it, the server uses a fresh JSON store via the new `DC_DATA_DIR` setting.
- One worker, a store reset before every test, unique synthetic names — tests do not depend on order or IDs.
- Extra users (operator, doctor) come from the `newUserContext` fixture, which settles and closes every context it
  created in teardown — also when a test fails.
- Teardown waits until every browser context has no request in flight (default context and the extra operator/doctor
  contexts), so a late request from one test (e.g. the public profile's scan call) cannot reach the server after the
  next test's reset. Verified: 68/68 on PostgreSQL with `--repeat-each=2` and **zero** FK/server errors in the log.
- Credentials in `tests/e2e/support/env.ts` are synthetic, test-only values for the local server.
- CI: `.github/workflows/e2e.yml` (postgres:17 service, Chromium, HTML report + traces + screenshots uploaded as an artifact).

## Coverage (34 tests)

| Priority | Spec | What is proven in the browser |
|---|---|---|
| P0 | `admin-auth.spec.ts` | Wrong password → announced error, no session · owner sign-in/out · OWNER creates an OPERATOR · operator has no owner navigation and gets 403 on `/api/admins` · disabling the operator revokes the **live** session (401 on next request, back to login, cannot sign in again) |
| P0 | `profile-lifecycle.spec.ts` | Wizard draft without consent ("publish now" disabled) → no public page / API (404) · consent + publish-on-save → public page shows the doctor · withdrawing consent auto-unpublishes → 404 · audit has CARD_CREATED, CONSENT_GRANTED, PROFILE_PUBLISHED, CONSENT_WITHDRAWN |
| P0 | `claim.spec.ts` | Blank card generated in the UI, PIN shown once · wrong PIN → error · printed PIN → profile published · 8 wrong PINs → locked; the correct PIN is then refused and the card stays UNCLAIMED |
| P1 | `print-export.spec.ts` | Print → READY_FOR_PRINT only; PRINTED only after "نعم، ثبت الطباعة" (audit PRINT_JOB + PRINT_CONFIRMED) · cancelled print stays unprinted · CSV export neutralises `=`, `+`, `-`, `@` payloads, also behind leading tab / CR / spaces |
| P1 | `a11y.spec.ts` | axe-core `wcag2a/2aa/21a/21aa` at **390 px and 1440 px**: login, overview with data, analytics, activity, users, wizard steps 1–4, blank-card / PIN / QR dialogs, public profile **Arabic and English**, claim form, unavailable page, print proof |
| P1 | `layout.spec.ts` | At **360, 390 and 1440 px**: `html[dir=rtl][lang=ar]` for admin; profile `dir/lang` switch rtl ⇄ ltr; no horizontal page overflow on login, dashboard, every wizard step (dialog inside the viewport), users, profile ar/en, claim form |
| P1 | `keyboard.spec.ts` | Keyboard-only sign-in with visible focus · wizard, blank-card and **QR** dialogs and the **public share sheet** take focus, trap Tab/Shift+Tab, close on Escape and return focus to the opener · close buttons have names · language switch operable from the keyboard with `aria-pressed` |
| — | `db-guard.spec.ts` | The suite refuses any database but local `doctor_cards_e2e` (other names, empty name, remote hosts) |

Evidence: every axe run is attached to the test as JSON (`axe-<page>-<width>.json` in the HTML report).
Local results (Chromium): 34/34 on the JSON store; 68/68 on PostgreSQL 17 with `--repeat-each=2`, zero FK/server errors.

## Issues found and fixed in this PR

| Found by | Problem (reproduction) | Fix |
|---|---|---|
| axe `button-name` (critical) @390 px | Sidebar nav buttons render icon-only below 800 px → no accessible name. Open `/` signed in at 390 px. | `aria-label` + `title` on each nav button, plus `aria-current="page"` for the active view |
| axe `button-name` (critical) @390 px | Top "خروج" button hides its text on mobile → no name | `aria-label="خروج"` (matches the visible text, WCAG 2.5.3) |
| axe `list` (serious) | Analytics "الأعلى مسحًا" `<ol>` contained a `<p>` when empty | Empty state is now an `<li>` |
| axe `scrollable-region-focusable` (serious) @390 px | Card and audit tables scroll horizontally but could not be reached by keyboard | `tabIndex=0`, `role="region"` and an `aria-label` on both `.table-wrap` containers (focus ring from the existing `:focus-visible` style) |
| keyboard.spec | Public share sheet (`/c/[token]`) had dialog roles but no focus move/trap/return | Uses the same `useDialog` hook |
| keyboard.spec | Modals had no `role="dialog"`/`aria-modal`/label, focus stayed behind them, Tab escaped, Escape did nothing, close buttons were unnamed | `src/components/use-dialog.ts` (focus in, Tab trap, Escape, focus return) on all five admin dialogs; `role="dialog" aria-modal="true" aria-labelledby`; `aria-label="إغلاق"` on close buttons |
| admin-auth.spec | Form errors were not announced (`.form-error` had no role) | `role="alert"` on admin form errors |
| E2E timeouts / privacy | `globals.css` `@import`ed Google Fonts: render-blocking third-party CSS, and every visitor's IP (patients opening a doctor page) was sent to Google | Fonts self-hosted with `next/font/google` (downloaded at build time); CSS uses `var(--font-dm-sans)` / `var(--font-plex-arabic)`. Suite time dropped from ~4 min to ~50 s |
| print-export.spec (flaky 500) | JSON dev store: on Windows `rename()` over `store.json` fails with `EPERM` while a concurrent request reads it | Bounded retry on `EPERM/EBUSY/EACCES` (dev adapter only; Production uses PostgreSQL) |

## Known limitations / not covered

- **Automated checks are not a full accessibility audit.** axe passing and the keyboard tests do not replace a manual
  pass with a screen reader (NVDA/VoiceOver, Arabic voice), zoom to 200 %/400 %, and reduced-motion review.
- Retention browser tests (dry run, run records, status banner) are intentionally **not** here: they depend on PR #6
  (migration 2 / `retentionOverview`). Add them after PR #6 merges.
- The admin login pre-fills the username `admin`. Not a defect for the tests (they select and replace it), but with
  individual accounts the prefill is unnecessary and reveals the bootstrap username — product decision.
- Contrast of some small admin captions passes axe at the tested sizes; a design review of 8–9 px text is still recommended.
- Browsers: Chromium only (CI). Safari/iOS is not covered.

## Phase 6B — Retention E2E (`tests/e2e/retention.spec.ts`, PostgreSQL only)

Builds on PR #6 (migration 2 · `dc_retention_runs`, `runRetention`, `/api/status` retention block). Playwright starts **two
servers on the same isolated store**: the primary one has no `CRON_SECRET` (like Production today), the second one
(`E2E.cronBaseURL`) has a synthetic secret. Seeding and fault injection use direct SQL on `doctor_cards_e2e`; injected
triggers and their functions are always dropped in `finally`. The specs skip without `E2E_DATABASE_URL` (CI provides PostgreSQL).

| Scenario | Proven |
|---|---|
| Dry run → real run | bearer dry run counts 2 expired scans and deletes nothing; real run deletes exactly the 2 expired, keeps the recent one; two `SUCCEEDED` rows (`dry_run` true/false, trigger `cron`, affected 2); dashboard "متأخر" warning before, **no warning after** |
| No `CRON_SECRET` | without credentials, with the would-be secret, `Bearer ` and `Bearer undefined` → 401; where a secret exists, wrong / longer / scheme-less → 401; nothing recorded; dashboard says the schedule cannot run |
| STARTED not recordable | trigger makes the `dc_retention_runs` insert fail → 500, expired scans untouched, no run rows |
| Deletion fails | trigger makes `DELETE FROM dc_scans` fail → 500 with `failureRecorded: true`; `FAILED` row with the error; status `lastFailureKind: failed`; dashboard "فشل آخر تشغيل"; the next good run deletes and **clears** the warning |
| Result not recordable | the deletion succeeds but the STARTED → SUCCEEDED update is refused → 500 with `resultRecorded: false, deleted: 2`; the run stays `STARTED` and, once older than 15 min, status/dashboard report it as **stuck** |
| Stuck | a run `STARTED` 20 min ago after an older success → status `stuck`, dashboard "تشغيل بدأ ولم يُسجَّل انتهاؤه" |
| Unavailable | run table unreadable → status `{ unavailable: true, stale: true }`, dashboard "تعذر قراءة حالة…" (table restored in `finally`) |
| Admin trigger | signed-in admin dry run is recorded with trigger `admin` |

Local: 84/84 on PostgreSQL 17 with `--repeat-each=2` (42 tests), zero FK/server errors; JSON store 34 passed + 8 skipped.
