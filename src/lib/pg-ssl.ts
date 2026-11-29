/**
 * TLS options for node-postgres. Remote databases get `{}` — encrypted AND the server certificate is verified
 * against Node's trusted CA store (Neon uses publicly trusted certificates). Local databases get no TLS.
 *
 * Note: node-postgres lets an `sslmode` in the connection string override this object. Neon URLs carry
 * `sslmode=require`, which pg ≥ 8 already treats as verify-full, so this matches what Production negotiates
 * today. An owner can still opt out explicitly with `sslmode=no-verify` in the URL — never in code.
 */
export function pgSslOption(connectionString: string): {} | undefined {
  let host = '';
  try { host = new URL(connectionString).hostname; } catch { /* unparseable: treat as remote and verify */ }
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' ? undefined : {};
}
