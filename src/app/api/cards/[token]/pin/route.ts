import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { regenerateClaimPin } from '@/lib/store';
export const runtime = 'nodejs';

/** Admin-only: regenerate the activation PIN of an UNCLAIMED card. Returned exactly once. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const { token } = await context.params;
  const result = await regenerateClaimPin(token, actorOf(session));
  if (!result) return NextResponse.json({ error: 'لا يمكن توليد كود لكارت مفعّل أو غير موجود.' }, { status: 409 });
  return NextResponse.json(result);
}
