// Shared untrusted-input handling for card payloads (admin create, admin edit, doctor claim, CSV import).
import { validatePortraitData } from './portrait-validation';
import { sanitizeExtras } from './profile-extras';

export const safeHttpsUrl = (value: unknown) => {
  if (!value || typeof value !== 'string') return '';
  try { return new URL(value).protocol === 'https:' ? value : ''; } catch { return ''; }
};
const text = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export type CardInputResult =
  | { ok: true; data: {
      doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string;
      clinicAddress: string; mapsUrl: string; website: string; bio: string;
      portraitData: string | null; extras: ReturnType<typeof sanitizeExtras>; edition: 'STANDARD' | 'LIMITED' | 'DEMO';
      consentProfile: boolean; consentPhoto: boolean;
    } }
  | { ok: false; error: string };

export function sanitizeCardInput(body: Record<string, unknown>, options: { requireName?: boolean } = {}): CardInputResult {
  const requireName = options.requireName !== false;
  const doctorNameAr = text(body.doctorNameAr, 100);
  if (requireName && !doctorNameAr) return { ok: false, error: 'اسم الطبيب بالعربي مطلوب.' };
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email))) {
    return { ok: false, error: 'صيغة البريد الإلكتروني غير صحيحة.' };
  }
  const consentPhoto = Boolean(body.consentPhoto);
  const portrait = consentPhoto ? validatePortraitData(body.portraitData) : { ok: true as const, data: null };
  if (!portrait.ok) return { ok: false, error: portrait.error };
  return {
    ok: true,
    data: {
      doctorNameAr,
      doctorNameEn: text(body.doctorNameEn, 100),
      specialty: text(body.specialty, 100),
      phone: text(body.phone, 40),
      whatsapp: text(body.whatsapp, 40),
      email: text(body.email, 160),
      clinicAddress: text(body.clinicAddress, 200),
      mapsUrl: safeHttpsUrl(body.mapsUrl),
      website: safeHttpsUrl(body.website),
      bio: text(body.bio, 500),
      portraitData: portrait.data,
      extras: sanitizeExtras(body.extras),
      edition: body.edition === 'LIMITED' ? 'LIMITED' : body.edition === 'DEMO' ? 'DEMO' : 'STANDARD',
      consentProfile: Boolean(body.consentProfile),
      consentPhoto,
    },
  };
}
