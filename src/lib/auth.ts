import { createHmac, timingSafeEqual } from 'node:crypto';
import { countAdmins, createAdmin, isAdminActive, recordAdminLogin, verifyAdminCredentials, type AdminSummary } from './store';
import type { Actor } from './consent';

const isProd = process.env.NODE_ENV === 'production';
const DEV_PASSWORD = 'doctorcards-preview-only';
const DEV_SECRET = 'local-preview-secret-change-before-any-real-use';
const SESSION_MS = 1000 * 60 * 60 * 12;

export type Session = { id: string; name: string; username: string; role: 'OWNER' | 'OPERATOR' };

/** Read lazily so env changes on Vercel are picked up per-invocation. */
function config() {
  const password = process.env.ADMIN_PASSWORD || (isProd ? '' : DEV_PASSWORD);
  const secret = process.env.AUTH_SECRET || (isProd ? '' : DEV_SECRET);
  // Login needs a strong signing secret; bootstrap (first-ever account) additionally needs ADMIN_PASSWORD.
  return { password, secret, bootstrapReady: password.length >= 12 && secret.length >= 32 };
}
/** True when the server has a strong signing secret configured. */
export function authConfigured() { return config().secret.length >= 32; }

function signature(value: string) { return createHmac('sha256', config().secret).update(value).digest('base64url'); }

function encodeSession(payload: Session & { exp: number }) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `v1.${body}.${signature(`v1.${body}`)}`;
}
export const sessionCookie = { httpOnly: true, sameSite: 'strict' as const, secure: isProd, path: '/', maxAge: SESSION_MS / 1000 };

export function parseSession(request: Request): (Session & { exp: number }) | null {
  if (config().secret.length < 32) return null;
  const raw = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith('dc_session='))?.slice('dc_session='.length);
  if (!raw) return null;
  const [version, body, sig] = raw.split('.');
  if (version !== 'v1' || !body || !sig) return null;
  const a = Buffer.from(sig); const b = Buffer.from(signature(`v1.${body}`));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Session & { exp: number };
    if (!(Number(parsed.exp) > Date.now()) || !parsed.id || !parsed.role) return null;
    return parsed;
  } catch { return null; }
}

/** Boolean check used across route guards. Verifies the admin account is still active, not just the token signature/expiry. */
export async function verifySession(request: Request) { return Boolean(await getSession(request)); }

/** Full identity for audit logging and role checks. Re-validates the account against the store on every call so disabled/deleted admins lose access immediately, not after the 12h token expiry. */
export async function getSession(request: Request): Promise<Session | null> {
  const parsed = parseSession(request);
  if (!parsed) return null;
  if (!(await isAdminActive(parsed.id).catch(() => false))) return null;
  return { id: parsed.id, name: parsed.name, username: parsed.username, role: parsed.role };
}

export const actorOf = (session: Session): Actor => ({ id: session.id, name: session.name, role: session.role });

/**
 * Signs in an individual admin. On first run (no admin accounts yet) and with a strong
 * ADMIN_PASSWORD set, bootstraps the initial OWNER account "admin" from the env password
 * so existing deployments keep working until individual accounts are created.
 */
export async function signIn(username: string, password: string, ip: string): Promise<{ ok: true; session: Session } | { ok: false; reason: 'not-configured' | 'invalid' | 'throttled' | 'disabled' }> {
  const { password: envPassword, bootstrapReady, secret } = config();
  if (secret.length < 32) return { ok: false, reason: 'not-configured' };
  if (throttled(ip)) return { ok: false, reason: 'throttled' };
  const normalized = username.trim().toLowerCase();
  const identity = { username: normalized };
  let admin = await verifyAdminCredentials(normalized, password);
  if (!admin && bootstrapReady) {
    const count = await countAdmins();
    if (count === 0 && normalized === 'admin' && envPassword === password) {
      await createAdmin({ username: 'admin', displayName: 'المدير العام', role: 'OWNER', password }, null);
      admin = await verifyAdminCredentials(normalized, password);
    }
  }
  if (!admin) {
    recordFailure(ip);
    await recordAdminLogin(null, identity.username, false).catch(() => undefined);
    return { ok: false, reason: 'invalid' };
  }
  clearFailures(ip);
  await recordAdminLogin(admin, identity.username, true).catch(() => undefined);
  return { ok: true, session: { id: admin.id, name: admin.displayName, username: admin.username, role: admin.role } };
}

export function createSessionToken(session: Session) { return encodeSession({ ...session, exp: Date.now() + SESSION_MS }); }

// Best-effort brute-force throttle (per server instance; see docs — front this with the platform WAF for production). 5 failures / 10 min per IP.
const attempts = new Map<string, { n: number; first: number }>();
export function throttled(ip: string) { const a = attempts.get(ip); return !!a && Date.now() - a.first < 600_000 && a.n >= 5; }
export function recordFailure(ip: string) { const a = attempts.get(ip); if (!a || Date.now() - a.first >= 600_000) attempts.set(ip, { n: 1, first: Date.now() }); else a.n += 1; }
export function clearFailures(ip: string) { attempts.delete(ip); }
export function clientIp(request: Request) { return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'; }

export type { AdminSummary };
