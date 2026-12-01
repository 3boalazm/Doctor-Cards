import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { grantDoctorAccess, revokeDoctorAccess } from '@/lib/store';

export const runtime = 'nodejs';

/** Admin: issue a new doctor edit code for this card. Returned exactly once; older codes and sessions stop working. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const { token } = await context.params;
  const result = await grantDoctorAccess(token, actorOf(session));
  if (!result) return NextResponse.json({ error: 'لا يمكن إصدار كود تعديل لكارت غير مفعّل أو ملغى.' }, { status: 409 });
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}

/** Admin: remove the doctor's edit access; signed-in doctor sessions end on their next request. */
export async function DELETE(request: Request, context: { params: Promise<{ token: string }> }) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const { token } = await context.params;
  const revoked = await revokeDoctorAccess(token, actorOf(session));
  return revoked ? NextResponse.json({ revoked: true }) : NextResponse.json({ error: 'الكارت مفيهوش صلاحية تعديل.' }, { status: 404 });
}
