import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { listAudit } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const limit = Number(new URL(request.url).searchParams.get('limit')) || 100;
  return NextResponse.json(await listAudit(limit), { headers: { 'Cache-Control': 'no-store' } });
}
