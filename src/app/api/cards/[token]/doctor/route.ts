import { NextResponse } from 'next/server';
import { doctorLogin, getDoctorCard, setProfileStatus, updateCardDetails } from '@/lib/store';
import { sanitizeCardInput } from '@/lib/card-input';
import { clientIp } from '@/lib/auth';
import { DOCTOR_COOKIE, createDoctorSessionToken, doctorActor, doctorCookieOptions, parseDoctorSession } from '@/lib/doctor-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Doctor self-service for ONE card: POST = sign in with the edit code, GET = current details, PUT = save, DELETE = sign out.

const attempts = new Map<string, { n: number; first: number }>();
function throttled(key: string) { const a = attempts.get(key); return !!a && Date.now() - a.first < 600_000 && a.n >= 12; }
function noteAttempt(key: string) { const a = attempts.get(key); if (!a || Date.now() - a.first >= 600_000) attempts.set(key, { n: 1, first: Date.now() }); else a.n += 1; }
const noStore = { 'Cache-Control': 'no-store' };

/** The card this request's doctor session may edit, or null (no/expired session, other card, access revoked). */
async function sessionCard(request: Request, token: string) {
  const session = parseDoctorSession(request);
  if (!session || session.token !== token) return null;
  return getDoctorCard(token, session.cardId, session.version);
}
function editable(card: NonNullable<Awaited<ReturnType<typeof getDoctorCard>>>) {
  const { serial, doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio, extras, portraitData, consentProfile, consentPhoto, profileStatus } = card;
  return { serial, doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio, extras, portraitData, consentProfile, consentPhoto, profileStatus };
}
const signedOut = () => NextResponse.json({ error: 'ادخل كود التعديل الأول.' }, { status: 401, headers: noStore });

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const key = `${clientIp(request)}:${token.slice(0, 12)}`;
  if (throttled(key)) return NextResponse.json({ error: 'محاولات كثيرة. استنى ١٠ دقايق وجرّب تاني.' }, { status: 429 });
  const body = await request.json().catch(() => null) as { code?: unknown } | null;
  noteAttempt(key);
  const result = await doctorLogin(token, body?.code);
  if (!result.ok) {
    if (result.reason === 'locked') return NextResponse.json({ error: 'اتقفل الدخول مؤقتًا بسبب محاولات غلط كتير. جرّب بعد 15 دقيقة أو كلّم الإدارة.' }, { status: 429 });
    if (result.reason === 'unavailable') return NextResponse.json({ error: 'الكارت ده مفيهوش صلاحية تعديل حاليًا. اطلب كود تعديل من إدارة Doctor Cards.' }, { status: 403 });
    return NextResponse.json({ error: 'كود التعديل غلط. اتأكد منه وجرّب تاني.' }, { status: 401 });
  }
  const sessionToken = createDoctorSessionToken({ token, cardId: result.cardId, version: result.version });
  if (!sessionToken) return NextResponse.json({ error: 'السيرفر مش متظبط للدخول حاليًا.' }, { status: 503 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DOCTOR_COOKIE, sessionToken, doctorCookieOptions);
  return response;
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const card = await sessionCard(request, token);
  return card ? NextResponse.json(editable(card), { headers: noStore }) : signedOut();
}

export async function PUT(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const card = await sessionCard(request, token);
  if (!card) return signedOut();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'بيانات غير صالحة.' }, { status: 400 });
  const input = sanitizeCardInput(body as Record<string, unknown>);
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  // The doctor edits their own details and consents; the card edition and lifecycle stay with the admins.
  const { edition: _edition, ...patch } = input.data;
  const actor = doctorActor(card.id);
  const updated = await updateCardDetails(token, patch, actor, 'doctor-edit');
  if (!updated.ok) return NextResponse.json({ error: 'الكارت مش متاح للتعديل.' }, { status: 409 });
  // A profile that was never published goes live once its doctor consents; one an admin unpublished stays hidden.
  let profileStatus = updated.card.profileStatus;
  if (profileStatus === 'DRAFT' && updated.card.consentProfile) {
    const published = await setProfileStatus(token, 'PUBLISHED', actor);
    if (published?.ok) profileStatus = published.card.profileStatus;
  }
  return NextResponse.json({ ...editable(updated.card), profileStatus }, { headers: noStore });
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DOCTOR_COOKIE, '', { ...doctorCookieOptions, maxAge: 0 });
  return response;
}
