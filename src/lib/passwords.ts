// Individual admin credentials. scrypt with per-password salt; constant-time verification.
// Hash format: scrypt:N:r:p:saltB64:hashB64 — self-describing so parameters can evolve.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384, R = 8, P = 1, KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt:${N}:${R}:${P}:${salt.toString('base64')}:${derived.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, n, r, p, saltB64, hashB64] = stored.split(':');
    if (scheme !== 'scrypt') return false;
    const derived = scryptSync(password, Buffer.from(saltB64, 'base64'), KEYLEN, { N: Number(n), r: Number(r), p: Number(p) });
    const expected = Buffer.from(hashB64, 'base64');
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
