// Scan-retention backstop for long-running dev/self-hosted processes only.
// In production (Vercel) deletion of 60-day-old scan events runs through the scheduled
// cron route /api/cron/scan-retention (see vercel.json "crons" and docs/audit-remediation.md).
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV === 'production') return;
  const { cleanupExpiredScans } = await import('./src/lib/store');
  void cleanupExpiredScans().catch((error) => console.error('[scan-retention] initial cleanup failed', error));
  const timer = setInterval(() => {
    void cleanupExpiredScans().catch((error) => console.error('[scan-retention] daily cleanup failed', error));
  }, 24 * 60 * 60 * 1000);
  timer.unref();
}
