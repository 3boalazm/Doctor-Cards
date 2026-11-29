// Activation PIN for blank (unclaimed) cards. The PIN is the second factor that
// possession of the printed QR alone does NOT grant — it is derived from a short
// human-typable code, so verification uses a timing-safe comparison and the database
// applies a per-card lockout after repeated failures. The PIN is stored encrypted
// (AES-256-GCM, key derived from AUTH_SECRET) so the admin print workspace can render
// it on reprints; it is never readable without the server secret.
import { createCipheriv, createDecipheriv, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const PIN_LENGTH = 6;

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (cachedKey) return cachedKey;
  const secret = process.env.AUTH_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'local-preview-secret-change-before-any-real-use');
  if (!secret) throw new Error('AUTH_SECRET is required to manage activation PINs.');
  cachedKey = scryptSync(secret, 'doctor-cards/activation-pin', 32);
  return cachedKey;
}

/** Six-digit numeric PIN (zero-padded), suitable for print and manual entry. */
export function generateClaimPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(PIN_LENGTH, '0');
}

export function encryptClaimPin(pin: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

export function decryptClaimPin(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    const raw = Buffer.from(payload, 'base64');
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function verifyClaimPin(pin: unknown, payload: string | null | undefined): boolean {
  if (typeof pin !== 'string') return false;
  const expected = decryptClaimPin(payload);
  if (!expected) return false;
  const a = Buffer.from(pin.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
