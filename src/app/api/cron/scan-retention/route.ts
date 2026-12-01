import { NextResponse } from 'next/server';
import { cleanupExpiredBookings, cleanupExpiredScans, countExpiredBookings, countExpiredScans, finishRetentionRun, recordAudit, startRetentionRun } from '@/lib/store';
import { actorOf, getSession } from '@/lib/auth';
import { isCronAuthorized } from '@/lib/cron-auth';
import { runRetention } from '@/lib/retention';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Scheduled retention: deletes detailed scan events older than 60 days (monthly aggregates are kept).
 * Vercel Cron calls this with `Authorization: Bearer ${CRON_SECRET}` (configured in vercel.json).
 * Manually: an authenticated admin can also trigger it.
 * Without CRON_SECRET only admin-session calls are accepted (fail-closed).
 *
 * `?dryRun=1` is non-destructive: it only counts what a real run would delete.
 * Each call writes a durable run record (STARTED → SUCCEEDED / FAILED) that /api/status reads,
 * plus a structured log line with the run id; see src/lib/retention.ts.
 */
async function handler(request: Request) {
  const viaCron = isCronAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET);
  const session = viaCron ? null : await getSession(request);
  if (!viaCron && !session) return NextResponse.json({ error: 'غير مصرح.' }, { status: 401 });

  const actor = viaCron ? null : actorOf(session!);
  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';
  const result = await runRetention({
    startRun: startRetentionRun,
    finishRun: finishRetentionRun,
    // Scan events older than 60 days + booking requests 60 days after their appointment (patient names/phones).
    countExpired: async () => (await countExpiredScans()) + (await countExpiredBookings()),
    deleteExpired: async () => (await cleanupExpiredScans()) + (await cleanupExpiredBookings()),
    audit: (action, details) => recordAudit(action, actor, details),
    log: (level, entry) => (level === 'error' ? console.error : console.log)(JSON.stringify(entry)),
  }, viaCron ? 'cron' : 'admin', dryRun);
  return NextResponse.json(result.body, { status: result.httpStatus });
}

export async function GET(request: Request) { return handler(request); }
export async function POST(request: Request) { return handler(request); }
