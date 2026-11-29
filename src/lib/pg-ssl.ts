/**
 * Connection settings for node-postgres with a TLS policy the connection string cannot weaken.
 *
 * node-postgres merges the parsed connection string OVER the options object, so an `sslmode=no-verify`,
 * `sslmode=disable`, `ssl=0`, `uselibpqcompat=true` or `sslrootcert=…` in the URL would silently replace
 * an `ssl` object passed in code. For remote hosts we therefore:
 *   1. reject every URL parameter that disables or weakens certificate / hostname verification, and
 *   2. strip the remaining TLS parameters (`sslmode=require|verify-ca|verify-full`, `ssl=true`) and set
 *      `ssl: { rejectUnauthorized: true }` ourselves — full chain AND hostname verification (verify-full)
 *      against Node's trusted CA store (Neon uses publicly trusted certificates).
 * Only localhost connections (local Postgres, PGlite socket in tests) skip TLS.
 */
export const INSECURE_DATABASE_TLS = 'INSECURE_DATABASE_TLS';

export type PgConnectionConfig = { connectionString: string; ssl?: { rejectUnauthorized: true }; sslnegotiation?: 'postgres' | 'direct' };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
/** sslmode values whose TLS we replace with verify-full. Everything else (disable/allow/prefer/no-verify/…) is refused. */
const ACCEPTED_SSLMODES = new Set(['require', 'verify-ca', 'verify-full']);
/** Parameters that point node-postgres at files or libpq semantics that can disable verification. */
const REFUSED_PARAMS = ['sslrootcert', 'sslcert', 'sslkey', 'sslpassword', 'uselibpqcompat'];

const refuse = (reason: string) => new Error(`${INSECURE_DATABASE_TLS}: ${reason}. Remove it from the database URL; certificate verification cannot be disabled.`);

export function isLocalDatabaseHost(connectionString: string) {
  try { return LOCAL_HOSTS.has(new URL(connectionString).hostname); } catch { return false; }
}

export function pgConnectionConfig(connectionString: string): PgConnectionConfig {
  let url: URL;
  try { url = new URL(connectionString); } catch { throw new Error(`${INSECURE_DATABASE_TLS}: the database URL could not be parsed`); }
  if (LOCAL_HOSTS.has(url.hostname)) return { connectionString };

  const params = url.searchParams;
  const sslmode = params.get('sslmode');
  if (sslmode !== null && !ACCEPTED_SSLMODES.has(sslmode)) throw refuse(`sslmode=${sslmode} disables or weakens TLS verification`);
  const ssl = params.get('ssl');
  if (ssl !== null && ssl !== 'true' && ssl !== '1') throw refuse(`ssl=${ssl} disables TLS`);
  for (const name of REFUSED_PARAMS) if (params.has(name)) throw refuse(`${name} overrides the TLS policy`);

  const negotiation = params.get('sslnegotiation');
  if (negotiation !== null && negotiation !== 'postgres' && negotiation !== 'direct') throw refuse(`sslnegotiation=${negotiation} is not supported`);
  const sslnegotiation = negotiation ?? undefined;
  for (const name of ['sslmode', 'ssl', 'sslnegotiation']) params.delete(name);
  return { connectionString: url.toString(), ssl: { rejectUnauthorized: true }, ...(sslnegotiation ? { sslnegotiation } : {}) };
}
