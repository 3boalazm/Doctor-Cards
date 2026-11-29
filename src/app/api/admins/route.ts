import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { createAdmin, listAdmins, setAdminDisabled } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Admin-user management. OWNER role only. No user deletion — deactivation keeps the audit trail intact. */
async function requireOwner(request: Request): Promise<{ session: import('@/lib/auth').Session | null; error: NextResponse | null }> {
  const session = await getSession(request);
  if (!session) return { session: null, error: NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 }) };
  if (session.role !== 'OWNER') return { session: null, error: NextResponse.json({ error: 'هذه العملية متاحة لدور المالك (OWNER) فقط.' }, { status: 403 }) };
  return { session, error: null };
}

export async function GET(request: Request) {
  const { session, error } = await requireOwner(request);
  if (error || !session) return error ?? NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  return NextResponse.json(await listAdmins(), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const { session, error } = await requireOwner(request);
  if (error || !session) return error ?? NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === 'string' ? body.username : '';
  const displayName = typeof body?.displayName === 'string' ? body.displayName : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const role = body?.role === 'OWNER' ? 'OWNER' : 'OPERATOR';
  if (!/^[a-z0-9._-]{3,40}$/.test(username.trim().toLowerCase())) return NextResponse.json({ error: 'اسم المستخدم: أحرف إنجليزية صغيرة وأرقام و . _ - فقط (3–40 حرفًا).' }, { status: 400 });
  if (password.length < 12) return NextResponse.json({ error: 'كلمة المرور يجب ألا تقل عن 12 حرفًا.' }, { status: 400 });
  const admin = await createAdmin({ username, displayName, role, password }, actorOf(session));
  if (!admin) return NextResponse.json({ error: 'اسم المستخدم مستخدم بالفعل أو غير صالح.' }, { status: 409 });
  return NextResponse.json(admin, { status: 201 });
}

export async function PATCH(request: Request) {
  const { session, error } = await requireOwner(request);
  if (error || !session) return error ?? NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id : '';
  const disabled = body?.disabled === true;
  if (!id) return NextResponse.json({ error: 'معرّف المستخدم مطلوب.' }, { status: 400 });
  if (id === session.id && disabled) return NextResponse.json({ error: 'لا يمكنك إيقاف حسابك الحالي.' }, { status: 400 });
  const result = await setAdminDisabled(id, disabled, actorOf(session));
  if (!result.ok) {
    if (result.reason === 'last-owner') return NextResponse.json({ error: 'لا يمكن إيقاف آخر مالك نشط في النظام.' }, { status: 409 });
    return NextResponse.json({ error: 'المستخدم غير موجود.' }, { status: 404 });
  }
  return NextResponse.json(result.admin);
}
