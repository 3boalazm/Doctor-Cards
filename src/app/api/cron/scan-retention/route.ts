import { NextResponse } from 'next/server';
import { cleanupExpiredScans, recordAudit } from '@/lib/store';
import { actorOf, getSession } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Scheduled retention: deletes detailed scan events older than 60 days (monthly aggregates are kept).
 * Vercel Cron calls this with `Authorization: Bearer ${CRON_SECRET}` (configured in vercel.json).
 * Manually: an authenticated admin can also trigger it.
 * Configure CRON_SECRET in the Vercel project; without it only admin-session calls are accepted.
 */
async function handler(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const viaCron = Boolean(cronSecret) && bearer === cronSecret;
  const session = await getSession(request);
  if (!viaCron && !session) return NextResponse.json({ error: 'غير مصرح.' }, { status: 401 });
  const started = Date.now();
  await cleanupExpiredScans();
  await recordAudit('RETENTION_RUN', viaCron ? null : actorOf(session!), viaCron ? 'تشغيل مجدول لحذف سجلات المسح الأقدم من 60 يومًا' : 'تشغيل يدوي لحذف سجلات المسح الأقدم من 60 يومًا').catch(() => undefined);
  return NextResponse.json({ ok: true, ranAt: new Date().toISOString(), durationMs: Date.now() - started, via: viaCron ? 'cron' : 'admin' });
}

export async function GET(request: Request) { return handler(request); }
export async function POST(request: Request) { return handler(request); }
