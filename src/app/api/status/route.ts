import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { persistenceMode, retentionOverview } from '@/lib/store';
import { errorText, summarizeRetention } from '@/lib/retention';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Operational readiness snapshot for the admin UI banner. Admin-only to avoid leaking infrastructure details. */
export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  // The retention run records are the durable evidence that retention actually ran (runtime logs are short-lived).
  let retention: (ReturnType<typeof summarizeRetention> & { unavailable?: false }) | { unavailable: true; stale: true } | null = null;
  if (persistenceMode !== 'missing') {
    try { retention = summarizeRetention(await retentionOverview()); }
    catch (error) {
      console.error(JSON.stringify({ event: 'status', stage: 'retention-overview', error: errorText(error) }));
      retention = { unavailable: true, stale: true };
    }
  }
  return NextResponse.json({
    persistence: persistenceMode,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    cronConfigured: Boolean(process.env.CRON_SECRET),
    retention,
    checkedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
