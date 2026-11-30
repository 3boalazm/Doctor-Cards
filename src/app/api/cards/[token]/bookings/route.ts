import { NextResponse } from 'next/server';
import { createBooking, getPublicCardSnapshot, listBookings } from '@/lib/store';
import { clientIp, verifySession } from '@/lib/auth';
import { validateBooking } from '@/lib/booking';
import { normalizeExtras } from '@/lib/profile-extras';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Best-effort anti-spam per instance: per visitor+card and per visitor overall.
const windows = new Map<string, { n: number; first: number }>();
function allow(key: string, max: number, ms: number) {
  const now = Date.now(); const entry = windows.get(key);
  if (!entry || now - entry.first >= ms) { windows.set(key, { n: 1, first: now }); return true; }
  entry.n += 1; return entry.n <= max;
}

/** Patient booking request (public). Only for published cards; the slot must be inside the doctor's working hours. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const ip = clientIp(request);
  if (!allow(`${ip}:${token}`, 5, 10 * 60_000) || !allow(`${ip}:*`, 20, 60 * 60_000)) {
    return NextResponse.json({ error: 'طلبات كتير. حاول تاني بعد شوية.' }, { status: 429 });
  }
  const card = await getPublicCardSnapshot(token);
  if (!card) return NextResponse.json({ error: 'البروفايل غير متاح حاليًا.' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const result = validateBooking(body, normalizeExtras(card.extras).hours);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  const booking = await createBooking(token, result.value);
  if (!booking) return NextResponse.json({ error: 'البروفايل غير متاح حاليًا.' }, { status: 404 });
  const { code, date, time, patientName } = booking;
  return NextResponse.json({ code, date, time, patientName }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

/** Booking requests of a card (admin only). */
export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const { token } = await context.params;
  return NextResponse.json(await listBookings(token, 30), { headers: { 'Cache-Control': 'no-store' } });
}
