import { NextResponse } from 'next/server';
import { cleanupExpiredScans, countExpiredScans, recordAudit } from '@/lib/store';
import { actorOf, getSession } from '@/lib/auth';
import { isCronAuthorized } from '@/lib/cron-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Scheduled retention: deletes detailed scan events older than 60 days (monthly aggregates are kept).
 * Vercel Cron calls this with `Authorization: Bearer ${CRON_SECRET}` (configured in vercel.json).
 * Manually: an authenticated admin can also trigger it.
 * Without CRON_SECRET only admin-session calls are accepted (fail-closed).
 *
 * `?dryRun=1` is non-destructive: it only counts what a real run would delete, so the cron can be
 * verified end-to-end before any data is removed. Every outcome is written to the audit log, which
 * is the durable record of whether retention ran (runtime logs are short-lived).
 */
async function handler(request: Request) {
  const viaCron = isCronAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET);
  const session = viaCron ? null : await getSession(request);
  if (!viaCron && !session) return NextResponse.json({ error: 'غير مصرح.' }, { status: 401 });

  const actor = viaCron ? null : actorOf(session!);
  const via = viaCron ? 'cron' : 'admin';
  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';
  const started = Date.now();
  try {
    if (dryRun) {
      const wouldDelete = await countExpiredScans();
      await recordAudit('RETENTION_DRY_RUN', actor, `فحص تجريبي (${via}): ${wouldDelete} سجل مسح أقدم من 60 يومًا سيتم حذفه — لم يُحذف شيء`).catch(() => undefined);
      return NextResponse.json({ ok: true, dryRun: true, wouldDelete, ranAt: new Date().toISOString(), durationMs: Date.now() - started, via });
    }
    const deleted = await cleanupExpiredScans();
    await recordAudit('RETENTION_RUN', actor, `${via === 'cron' ? 'تشغيل مجدول' : 'تشغيل يدوي'}: حُذف ${deleted} سجل مسح أقدم من 60 يومًا`).catch(() => undefined);
    return NextResponse.json({ ok: true, dryRun: false, deleted, ranAt: new Date().toISOString(), durationMs: Date.now() - started, via });
  } catch (error) {
    console.error('[scan-retention] run failed', error);
    await recordAudit('RETENTION_FAILED', actor, `فشل تشغيل حذف سجلات المسح (${via})`).catch(() => undefined);
    return NextResponse.json({ ok: false, error: 'تعذر تنفيذ حذف سجلات المسح.' }, { status: 500 });
  }
}

export async function GET(request: Request) { return handler(request); }
export async function POST(request: Request) { return handler(request); }
