import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { recordPrintJob } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Records an authorized print run (who, when, sheet layout, which cards). Cards become READY_FOR_PRINT; only the separate admin confirmation (PATCH confirm-printed) marks them PRINTED. */
export async function POST(request: Request) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const cardTokens: string[] = Array.isArray(body?.cardTokens) ? body.cardTokens.filter((v: unknown): v is string => typeof v === 'string').slice(0, 250) : [];
  if (!cardTokens.length) return NextResponse.json({ error: 'اختر الكروت المراد تسجيل طباعتها.' }, { status: 400 });
  const sheetRaw = typeof body?.sheet === 'string' ? body.sheet.toLowerCase() : 'single';
  const sheet = sheetRaw === 'a4' ? 'A4' : sheetRaw === 'a5' ? 'A5' : 'single';
  const job = await recordPrintJob({ cardTokens, sheet, bleed: body?.bleed !== false, cropMarks: body?.cropMarks !== false, note: typeof body?.note === 'string' ? body.note : '' }, actorOf(session));
  return NextResponse.json(job, { status: 201 });
}
