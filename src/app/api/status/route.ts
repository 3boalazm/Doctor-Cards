import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { usingPostgres } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Operational readiness snapshot for the admin UI banner. Admin-only to avoid leaking infrastructure details. */
export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  return NextResponse.json({
    persistence: usingPostgres ? 'postgres' : 'local-json',
    nodeEnv: process.env.NODE_ENV ?? 'development',
    cronConfigured: Boolean(process.env.CRON_SECRET),
    checkedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}
