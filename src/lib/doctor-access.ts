// Doctor self-edit access. An admin grants a doctor a personal edit code for ONE card (or the doctor receives it
// when activating a blank card). Entering the code at /c/<token>/edit starts a doctor session that can edit that
// card's details only — nothing else in the system. The code is stored as a scrypt hash, wrong codes count
// towards a per-card lockout, and every grant/revoke bumps a version number that invalidates older sessions.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { hashPassword, verifyPassword } from './passwords.ts'; // explicit extension: loaded directly by Node in scripts
import type { Actor } from './consent';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const CODE_LENGTH = 8;
export const EDIT_MAX_FAILURES = 8;
export const EDIT_LOCK_MINUTES = 15;
export const DOCTOR_COOKIE = 'dc_doctor';
const SESSION_MS = 1000 * 60 * 60 * 24 * 30;

/** Eight characters shown as XXXX-XXXX (~40 bits; brute force is stopped by the per-card lockout). */
export function generateEditCode(): string {
  const raw = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(0, ALPHABET.length)]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
/** Case-, space- and dash-insensitive; Arabic users often type lowercase or drop the dash. */
export function normalizeEditCode(input: unknown): string {
  return typeof input === 'string' ? input.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}
export const hashEditCode = (code: string) => hashPassword(normalizeEditCode(code));
export function verifyEditCode(input: unknown, hash: string | null | undefined): boolean {
  const code = normalizeEditCode(input);
  return Boolean(hash) && code.length === CODE_LENGTH && verifyPassword(code, String(hash));
}

export const doctorActor = (cardId: string): NonNullable<Actor> => ({ id: `doctor:${cardId}`, name: 'الطبيب (تعديل ذاتي)', role: 'DOCTOR' });

export type DoctorSession = { token: string; cardId: string; version: number; exp: number };

function secret() {
  const value = process.env.AUTH_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'local-preview-secret-change-before-any-real-use');
  return value.length >= 32 ? value : '';
}
// Domain-separated from the admin session signature, so one can never be replayed as the other.
const sign = (value: string, key: string) => createHmac('sha256', key).update(`doctor-session:${value}`).digest('base64url');

export function createDoctorSessionToken(session: Omit<DoctorSession, 'exp'>): string | null {
  const key = secret();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify({ ...session, exp: Date.now() + SESSION_MS }), 'utf8').toString('base64url');
  return `d1.${body}.${sign(`d1.${body}`, key)}`;
}

/** Signature + expiry only; callers must also check the card's current access version (getDoctorCard). */
export function parseDoctorSession(request: Request): DoctorSession | null {
  const key = secret();
  if (!key) return null;
  const raw = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${DOCTOR_COOKIE}=`))?.slice(DOCTOR_COOKIE.length + 1);
  if (!raw) return null;
  const [version, body, sig] = raw.split('.');
  if (version !== 'd1' || !body || !sig) return null;
  const a = Buffer.from(sig); const b = Buffer.from(sign(`d1.${body}`, key));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DoctorSession;
    if (!(Number(parsed.exp) > Date.now()) || typeof parsed.token !== 'string' || typeof parsed.cardId !== 'string' || !Number.isInteger(parsed.version)) return null;
    return parsed;
  } catch { return null; }
}

export const doctorCookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: SESSION_MS / 1000 };
