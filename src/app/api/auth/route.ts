import { NextResponse } from 'next/server';
import { authConfigured, clientIp, createSessionToken, getSession, sessionCookie, signIn } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const session = await getSession(request);
  return NextResponse.json({ authenticated: Boolean(session), configured: authConfigured(), admin: session ? { name: session.name, username: session.username, role: session.role } : null }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(request: Request) {
  if (!authConfigured()) return NextResponse.json({ error: 'الدخول غير مُفعّل: ضبط AUTH_SECRET (32+ حرف) على الخادم.' }, { status: 503 });
  const ip = clientIp(request);
  const body = await request.json().catch(() => null);
  const username = typeof body?.username === 'string' ? body.username : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!username.trim() || !password) return NextResponse.json({ error: 'أدخل اسم المستخدم وكلمة المرور.' }, { status: 400 });
  const result = await signIn(username, password, ip);
  if (!result.ok) {
    if (result.reason === 'throttled') return NextResponse.json({ error: 'محاولات كثيرة. حاول بعد 10 دقائق.' }, { status: 429 });
    return NextResponse.json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' }, { status: 401 });
  }
  const response = NextResponse.json({ authenticated: true, admin: { name: result.session.name, username: result.session.username, role: result.session.role } });
  response.cookies.set('dc_session', createSessionToken(result.session), sessionCookie);
  return response;
}
export async function DELETE() {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set('dc_session', '', { ...sessionCookie, maxAge: 0 });
  return response;
}
