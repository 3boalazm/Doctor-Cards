import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import { getAnalytics } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  return NextResponse.json(await getAnalytics(), { headers: { 'Cache-Control': 'no-store' } });
}
