import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * True only when CRON_SECRET is configured and the request carries exactly `Bearer <CRON_SECRET>`.
 * Both sides are hashed to a fixed length first so the comparison is constant-time and does not
 * reveal the secret's length. A missing or empty secret always fails (fail-closed).
 */
export function isCronAuthorized(authorizationHeader: string | null | undefined, cronSecret: string | undefined): boolean {
  if (!cronSecret || !authorizationHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match) return false;
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(match[1]), digest(cronSecret));
}
