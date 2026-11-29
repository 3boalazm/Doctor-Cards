import { NextResponse } from 'next/server';
import { createCard, listCards } from '@/lib/store';
import { actorOf, getSession, verifySession } from '@/lib/auth';
import { sanitizeCardInput } from '@/lib/card-input';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  return NextResponse.json(await listCards(), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'بيانات غير صالحة.' }, { status: 400 });
  const input = sanitizeCardInput(body as Record<string, unknown>);
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  // Publication requires recorded consent; without it the card is created as a DRAFT.
  const publish = body.publish !== false && input.data.consentProfile;
  const card = await createCard({ ...input.data, profileStatus: publish ? 'PUBLISHED' : 'DRAFT' }, actorOf(session));
  return NextResponse.json(card, { status: 201 });
}
