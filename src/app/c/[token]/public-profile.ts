import { getPublicCardSnapshot } from '@/lib/store';
import { normalizeExtras, type ProfileExtras } from '@/lib/profile-extras';

/** The public fields of a published card — same rules as GET /api/cards/[token] (portrait only with photo consent). */
export type PublicProfile = {
  doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string;
  clinicAddress: string; mapsUrl: string; website: string; bio: string; portraitData: string | null; extras: ProfileExtras;
};

/** Server-side load for the directions and booking pages. Does NOT record a scan (only the profile visit counts). */
export async function loadPublicProfile(token: string): Promise<PublicProfile | null> {
  const card = await getPublicCardSnapshot(token);
  if (!card) return null;
  const { doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio } = card;
  return { doctorNameAr, doctorNameEn, specialty, phone, whatsapp, email, clinicAddress, mapsUrl, website, bio, portraitData: card.consentPhoto ? card.portraitData ?? null : null, extras: normalizeExtras(card.extras) };
}
