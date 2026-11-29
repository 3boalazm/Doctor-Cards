import { NextResponse } from 'next/server';
import { actorOf, getSession } from '@/lib/auth';
import { createBlankCards } from '@/lib/store';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  const count = Number(body?.count);
  if (!Number.isInteger(count) || count < 1 || count > 250) return NextResponse.json({ error: 'عدد الكروت لازم يكون من 1 إلى 250.' }, { status: 400 });
  const cards = await createBlankCards(count, actorOf(session));
  // claimPin is returned exactly once, at generation time. Store them now (e.g. print the delivery sheet); they cannot be recovered later, only regenerated.
  return NextResponse.json({ count: cards.length, cards }, { status: 201 });
}
