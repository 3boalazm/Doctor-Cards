import { NextResponse } from 'next/server';
import { claimUnclaimedCard } from '@/lib/store';
import { sanitizeCardInput } from '@/lib/card-input';
import { clientIp } from '@/lib/auth';
import { DOCTOR_COOKIE, createDoctorSessionToken, doctorCookieOptions } from '@/lib/doctor-access';

export const runtime = 'nodejs';

// Best-effort throttle per IP+token (per instance). The authoritative lockout lives on the card row itself.
const attempts = new Map<string, { n: number; first: number }>();
function throttled(key: string) { const a = attempts.get(key); return !!a && Date.now() - a.first < 600_000 && a.n >= 12; }
function noteAttempt(key: string) { const a = attempts.get(key); if (!a || Date.now() - a.first >= 600_000) attempts.set(key, { n: 1, first: Date.now() }); else a.n += 1; }

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const ip = clientIp(request);
  const throttleKey = `${ip}:${token.slice(0, 12)}`;
  if (throttled(throttleKey)) return NextResponse.json({ error: 'محاولات كثيرة. انتظر ١٠ دقائق ثم حاول مرة أخرى.' }, { status: 429 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'بيانات غير صالحة.' }, { status: 400 });
  if (body.consentProfile !== true) return NextResponse.json({ error: 'يلزم الموافقة على نشر البيانات لإكمال تفعيل الكارت.' }, { status: 400 });
  const input = sanitizeCardInput(body as Record<string, unknown>);
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });

  noteAttempt(throttleKey);
  const result = await claimUnclaimedCard(token, input.data, (body as Record<string, unknown>).claimPin);
  if (!result.ok) {
    if (result.reason === 'not-found') return NextResponse.json({ error: 'الكارت تم تفعيله بالفعل أو لم يعد متاحًا.' }, { status: 409 });
    if (result.reason === 'locked') return NextResponse.json({ error: 'تم قفل التفعيل مؤقتًا بسبب محاولات خاطئة كثيرة. حاول بعد 15 دقيقة أو راجع الإدارة.', lockedUntil: result.lockedUntil }, { status: 429 });
    if (result.reason === 'missing-pin') return NextResponse.json({ error: 'هذا الكارت بلا كود تفعيل. راجع الإدارة لتوليده من لوحة التحكم.' }, { status: 409 });
    return NextResponse.json({ error: 'كود التفعيل غير صحيح. الكود مطبوع على الكارت أو يصلك مع التسليم.' }, { status: 401 });
  }
  // The doctor's edit code is shown once; this device is also signed in for editing straight away.
  const response = NextResponse.json({ status: result.card.status, serial: result.card.serial, editCode: result.editCode }, { headers: { 'Cache-Control': 'no-store' } });
  const sessionToken = createDoctorSessionToken({ token, cardId: result.card.id, version: result.editVersion });
  if (sessionToken) response.cookies.set(DOCTOR_COOKIE, sessionToken, doctorCookieOptions);
  return response;
}
