import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { lastAudit, persistenceMode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A daily cron that has not produced a RETENTION_RUN for this long is reported as stale. */
const RETENTION_STALE_HOURS = 36;

/** Operational readiness snapshot for the admin UI banner. Admin-only to avoid leaking infrastructure details. */
export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  // The audit log is the durable evidence that retention actually ran (runtime logs are short-lived).
  const [lastRun, lastFailure] = persistenceMode === 'missing'
    ? [null, null]
    : await Promise.all([lastAudit(['RETENTION_RUN']).catch(() => null), lastAudit(['RETENTION_FAILED']).catch(() => null)]);
  const lastRunAt = lastRun?.at ?? null;
  const stale = !lastRunAt || Date.now() - new Date(lastRunAt).getTime() > RETENTION_STALE_HOURS * 60 * 60 * 1000;
  return NextResponse.json({
    persistence: persistenceMode,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    cronConfigured: Boolean(process.env.CRON_SECRET),
    retention: { lastRunAt, lastRunDetails: lastRun?.details ?? null, lastFailureAt: lastFailure?.at ?? null, stale, staleAfterHours: RETENTION_STALE_HOURS },
    checkedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
