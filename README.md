# Doctor Cards

Dedicated internal software for managing doctors' profiles and QR cards, preparing paper-card artwork, tracking distribution, and measuring QR scans with privacy-conscious retention.

## Product specifications

- [P0 Product Foundation](docs/P0-product-foundation.md) — confirmed product decisions and scope.
- [P1 Doctor Profile Specification](docs/P1-profile-specification.md) — public fields, validation, consent, and publication rules.
- [P1 Technical Specification](docs/P1-technical-specification.md) — architecture, data relationships, QR lifecycle, privacy, and vertical-slice criteria.
- [P1 Print Specification](docs/P1-print-specification.md) — fixed-size output and supplier-dependent settings.
- [P1 Implementation Status](docs/P1-implementation-status.md) — what currently runs and what is still required before real data/production.
- [Audit Remediation](docs/audit-remediation.md) — status of every finding in the full product & UX audit, plus the operational checklist.
- [Vercel Setup Checklist](docs/vercel-setup.md) — project settings, environment-variable names, and deployment blockers.

## Run the local prototype

```bash
npm install
npm run dev
```

Open `http://localhost:3000` and sign in as `admin` with the local preview password `doctorcards-preview-only` (development only; the first sign-in bootstraps an OWNER account). The tool supports the full lifecycle: draft → review → publish, blank-card bulk generation with one-time activation PINs, PIN-gated claiming, consent evidence, suspend / revoke, distribution and print-job tracking, an analytics view, an audit log, CSV import/export, and a 90 × 55 mm print proof that records the print run.

Run `npm test` for the integration smoke suite (auth bootstrap, lifecycle, consent evidence, PIN claim, audit, analytics, retention) and `node scripts/pg-store-test.mjs` for the PGlite-backed Postgres store tests.

**Important:** local storage is a JSON development adapter under `.data/` — fictional test records only. Never deploy real doctor data without the Production checklist in [docs/audit-remediation.md](docs/audit-remediation.md): PostgreSQL with backups and restore drills, `CRON_SECRET` with the Vercel cron verified, physical print approval, and reviewed consent wording.


## Production login
Set `ADMIN_PASSWORD` (12+ chars) and `AUTH_SECRET` (32+ chars, `openssl rand -hex 32`) and `CRON_SECRET` (random) in Vercel → Settings → Environment Variables (Production), plus `POSTGRES_URL` (pooled), then redeploy. The first login as `admin` bootstraps the OWNER account; afterwards create individual accounts from the "المستخدمون" view and stop using the shared password. Never commit secrets.
