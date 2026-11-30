import { NextResponse } from 'next/server';
import { deleteCard, getAdminCard, getCardForPrint, getPublicCardSnapshot, getUnclaimedCard, recordScan, setCardStatus, revokeCard, setDistributionStatus, setPrintStatus, setProfileStatus, updateCardDetails, listConsents, confirmPrintJob } from '@/lib/store';
import { actorOf, getSession, verifySession } from '@/lib/auth';
import { sanitizeCardInput } from '@/lib/card-input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const mode = new URL(request.url).searchParams.get('mode');
  if (mode === 'print' || mode === 'admin' || mode === 'consents') {
    if (!await verifySession(request)) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
    if (mode === 'print') {
      const card = await getCardForPrint(token);
      if (!card) return NextResponse.json({ error: 'هذا الكارت غير مؤهل للطباعة — يجب أن يكون كارت تفعيل (غير مُفعّل) أو بروفايل منشور نشط.' }, { status: 404 });
      return NextResponse.json(card, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (mode === 'admin') {
      const card = await getAdminCard(token);
      if (!card) return NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
      return NextResponse.json(card, { headers: { 'Cache-Control': 'no-store' } });
    }
    const card = await getAdminCard(token);
    if (!card) return NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
    return NextResponse.json(await listConsents(card.id), { headers: { 'Cache-Control': 'no-store' } });
  }
  const unclaimed = await getUnclaimedCard(token);
  if (unclaimed) {
    await recordScan(token);
    return NextResponse.json({ state: 'UNCLAIMED', serial: unclaimed.serial, pinRequired: unclaimed.pinRequired }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const card = await getPublicCardSnapshot(token);
  if (!card) return NextResponse.json({ error: 'البروفايل غير متاح حاليًا.' }, { status: 404 });
  await recordScan(token);
  const { doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio, extras } = card;
  return NextResponse.json({ state: 'ACTIVE', doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio, extras, portraitData: card.consentPhoto ? card.portraitData : null }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Permanent delete (OWNER only). The body must repeat the card's serial — a server-side guard against an accidental
 * or replayed call. Irreversible: the card, its scans and its consent records are removed.
 */
export async function DELETE(request: Request, context: { params: Promise<{ token: string }> }) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  if (session.role !== 'OWNER') return NextResponse.json({ error: 'الحذف النهائي متاح للمالك (OWNER) فقط.' }, { status: 403 });
  const { token } = await context.params;
  const body = await request.json().catch(() => null) as { confirmSerial?: unknown } | null;
  const card = await getAdminCard(token);
  if (!card) return NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
  if (typeof body?.confirmSerial !== 'string' || body.confirmSerial.trim().toUpperCase() !== card.serial.toUpperCase()) {
    return NextResponse.json({ error: 'اكتب سيريال الكارت بالظبط لتأكيد الحذف.' }, { status: 400 });
  }
  const deleted = await deleteCard(token, actorOf(session));
  return deleted ? NextResponse.json({ deleted: true, serial: deleted.serial }) : NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
}

export async function PATCH(request: Request, context: { params: Promise<{ token: string }> }) {
  const session = await getSession(request);
  if (!session) return NextResponse.json({ error: 'سجل الدخول أولاً.' }, { status: 401 });
  const actor = actorOf(session);
  const { token } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'بيانات غير صالحة.' }, { status: 400 });

  if (body.action === 'toggle-status') {
    const updated = await setCardStatus(token, body.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE', actor);
    return updated ? NextResponse.json({ status: updated.status }) : NextResponse.json({ error: 'لا يمكن تغيير حالة هذا الكارت (ملغى أو غير مفعّل).' }, { status: 409 });
  }
  if (body.action === 'toggle-distribution') {
    const updated = await setDistributionStatus(token, body.distributionStatus === 'DISTRIBUTED' ? 'DISTRIBUTED' : 'NOT_DISTRIBUTED', actor);
    return updated ? NextResponse.json({ distributionStatus: updated.distributionStatus }) : NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
  }
  if (body.action === 'revoke') {
    const updated = await revokeCard(token, actor);
    return updated ? NextResponse.json({ status: updated.status }) : NextResponse.json({ error: 'الكارت غير موجود أو أُلغي بالفعل.' }, { status: 404 });
  }
  if (body.action === 'set-profile-status') {
    const desired = body.profileStatus === 'PUBLISHED' ? 'PUBLISHED' : body.profileStatus === 'UNPUBLISHED' ? 'UNPUBLISHED' : 'DRAFT';
    const result = await setProfileStatus(token, desired, actor);
    if (!result) return NextResponse.json({ error: 'الكارت غير موجود أو ملغى.' }, { status: 404 });
    if (!result.ok) return NextResponse.json({ error: 'يلزم الموافقة على نشر بيانات البروفايل قبل النشر.' }, { status: 400 });
    return NextResponse.json({ profileStatus: result.card.profileStatus });
  }
  if (body.action === 'confirm-printed') {
    const tokens: string[] = Array.isArray(body?.cardTokens) ? body.cardTokens.filter((v: unknown): v is string => typeof v === 'string').slice(0, 250) : [token];
    const result = await confirmPrintJob(tokens, actor);
    return NextResponse.json(result, { status: 200 });
  }
  if (body.action === 'set-print-status') {
    const desired = body.printStatus === 'PRINTED' ? 'PRINTED' : body.printStatus === 'READY_FOR_PRINT' ? 'READY_FOR_PRINT' : 'NOT_PRINTED';
    const updated = await setPrintStatus(token, desired, actor);
    return updated ? NextResponse.json({ printStatus: updated.printStatus }) : NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
  }

  const input = sanitizeCardInput(body as Record<string, unknown>);
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
  const updated = await updateCardDetails(token, input.data, actor);
  if (!updated.ok) {
    return updated.reason === 'revoked'
      ? NextResponse.json({ error: 'هذا الكارت ملغى نهائيًا ولا يمكن تعديله.' }, { status: 409 })
      : NextResponse.json({ error: 'الكارت غير موجود.' }, { status: 404 });
  }
  return NextResponse.json(updated.card);
}
