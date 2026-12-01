// Durable consent evidence. Every grant/withdrawal of a profile or photo consent is
// recorded as an append-only event with the text version the person saw, the actor who
// recorded it, and its source. The card row keeps the current effective booleans for
// fast public rendering; these events are the audit trail behind them.

export const CONSENT_TEXT_VERSION = '2026-11-consent-v1';

export const CONSENT_TEXT = {
  PROFILE: 'أوافق على نشر بيانات التواصل والملف المهني الخاصة بي في صفحتي العامة على رابط QR الخاص بكارتي، وأتحمل مسؤولية صحة البيانات التي أدخلها، ويحق لي سحب الموافقة في أي وقت عبر إدارة Doctor Cards.',
  PHOTO: 'أوافق على نشر صورتي الشخصية على صفحتي العامة وكارتي المطبوع، ويحق لي سحب الموافقة في أي وقت عبر إدارة Doctor Cards.',
} as const;

export type ConsentKind = keyof typeof CONSENT_TEXT;
export type ConsentSource = 'admin-create' | 'admin-edit' | 'admin-publish' | 'admin-unpublish' | 'doctor-claim' | 'doctor-edit' | 'import' | 'system';

export type Actor = { id: string; name: string; role?: string } | null;
export type ConsentEvent = {
  id: string;
  at: string;
  cardId: string;
  cardSerial: string;
  kind: ConsentKind;
  action: 'GRANT' | 'WITHDRAW';
  source: ConsentSource;
  actorId: string | null;
  actorName: string;
  textVersion: string;
};

export function consentActorName(actor: Actor) {
  return actor ? actor.name : 'الطبيب (تفعيل الكارت)';
}
