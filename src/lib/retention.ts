/**
 * Scan-retention runs. The durable source of truth for "did retention run?" is the run record
 * (dc_retention_runs / store.retentionRuns), written STARTED before any work and SUCCEEDED / FAILED after.
 * Audit entries are an auxiliary, human-readable trail. Kept free of Next.js / path-alias imports so tests
 * can load it directly with Node.
 */
export type RetentionTrigger = 'cron' | 'admin';
export type RetentionRunStatus = 'STARTED' | 'SUCCEEDED' | 'FAILED';
export type RetentionRun = {
  id: string; trigger: RetentionTrigger; dryRun: boolean; status: RetentionRunStatus;
  startedAt: string; finishedAt: string | null; durationMs: number | null;
  /** Rows deleted (real run) or rows that would be deleted (dry run). */
  affected: number | null; error: string | null;
};
export type RetentionOutcome = { status: 'SUCCEEDED'; affected: number } | { status: 'FAILED'; error: string };
export type RetentionOverview = {
  /** Latest successful real (deleting) run — what "retention is working" means. */
  lastSuccess: RetentionRun | null;
  lastDryRun: RetentionRun | null;
  lastFailure: RetentionRun | null;
  /** Latest run still STARTED after RETENTION_STUCK_MINUTES: it crashed or could not record its result. */
  lastStuck: RetentionRun | null;
};

/** A daily cron without a successful real run for this long is reported as stale. */
export const RETENTION_STALE_HOURS = 36;
/** A run that has not finished after this long is treated as failed. */
export const RETENTION_STUCK_MINUTES = 15;

/** Short, log-safe error text (no stack, bounded length). */
export const errorText = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).replace(/\s+/g, ' ').slice(0, 300);

export type RetentionDeps = {
  startRun: (trigger: RetentionTrigger, dryRun: boolean) => Promise<RetentionRun>;
  finishRun: (id: string, outcome: RetentionOutcome) => Promise<RetentionRun>;
  countExpired: () => Promise<number>;
  deleteExpired: () => Promise<number>;
  audit: (action: string, details: string) => Promise<unknown>;
  log: (level: 'info' | 'error', entry: Record<string, unknown>) => void;
};
export type RetentionResult = { httpStatus: number; body: Record<string, unknown> };

/**
 * Executes one retention run. Every failure is visible: a run that cannot record its start does nothing;
 * a run that cannot record its result answers 500 (and stays STARTED, which the status endpoint reports
 * as stuck); audit-write failures are logged and returned as `auditRecorded: false`, never swallowed.
 */
export async function runRetention(deps: RetentionDeps, trigger: RetentionTrigger, dryRun: boolean): Promise<RetentionResult> {
  const started = Date.now();
  const base = { event: 'scan-retention', trigger, dryRun };
  const audit = async (action: string, details: string, runId: string) => {
    try { await deps.audit(action, details); return true; }
    catch (error) { deps.log('error', { ...base, runId, stage: 'audit', action, error: errorText(error) }); return false; }
  };

  let run: RetentionRun;
  try { run = await deps.startRun(trigger, dryRun); }
  catch (error) {
    deps.log('error', { ...base, stage: 'start', error: errorText(error) });
    return { httpStatus: 500, body: { ok: false, dryRun, error: 'تعذر تسجيل بدء التشغيل — لم يُحذف أي شيء.' } };
  }

  let affected: number;
  try { affected = dryRun ? await deps.countExpired() : await deps.deleteExpired(); }
  catch (error) {
    const message = errorText(error);
    deps.log('error', { ...base, runId: run.id, stage: 'execute', durationMs: Date.now() - started, error: message });
    let failureRecorded = true;
    try { await deps.finishRun(run.id, { status: 'FAILED', error: message }); }
    catch (finishError) { failureRecorded = false; deps.log('error', { ...base, runId: run.id, stage: 'finish-failed', error: errorText(finishError) }); }
    const auditRecorded = await audit('RETENTION_FAILED', `فشل تشغيل حذف سجلات المسح (${trigger}) — run ${run.id}`, run.id);
    return { httpStatus: 500, body: { ok: false, dryRun, runId: run.id, failureRecorded, auditRecorded, error: 'تعذر تنفيذ حذف سجلات المسح.' } };
  }

  const durationMs = Date.now() - started;
  try { await deps.finishRun(run.id, { status: 'SUCCEEDED', affected }); }
  catch (error) {
    deps.log('error', { ...base, runId: run.id, stage: 'finish', affected, durationMs, error: errorText(error) });
    return { httpStatus: 500, body: { ok: false, dryRun, runId: run.id, ...(dryRun ? { wouldDelete: affected } : { deleted: affected }), resultRecorded: false, error: 'نُفذ التشغيل لكن تعذر تسجيل نتيجته.' } };
  }
  deps.log('info', { ...base, runId: run.id, status: 'SUCCEEDED', affected, durationMs });

  const auditRecorded = dryRun
    ? await audit('RETENTION_DRY_RUN', `فحص تجريبي (${trigger}): ${affected} سجل قديم (مسح أو طلب حجز) سيتم حذفه — لم يُحذف شيء`, run.id)
    : await audit('RETENTION_RUN', `${trigger === 'cron' ? 'تشغيل مجدول' : 'تشغيل يدوي'}: حُذف ${affected} سجل قديم (مسح أقدم من 60 يومًا أو طلب حجز مر على ميعاده 60 يومًا)`, run.id);
  return {
    httpStatus: 200,
    body: { ok: true, dryRun, runId: run.id, ...(dryRun ? { wouldDelete: affected } : { deleted: affected }), ranAt: new Date().toISOString(), durationMs, via: trigger, auditRecorded },
  };
}

/** Admin status view of the run records. */
export function summarizeRetention(overview: RetentionOverview, now = Date.now()) {
  const lastRunAt = overview.lastSuccess?.finishedAt ?? overview.lastSuccess?.startedAt ?? null;
  const failures = [overview.lastFailure, overview.lastStuck].filter((run): run is RetentionRun => Boolean(run));
  const latestFailure = failures.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
  return {
    lastRunAt,
    lastRunDeleted: overview.lastSuccess?.affected ?? null,
    lastRunTrigger: overview.lastSuccess?.trigger ?? null,
    lastDryRunAt: overview.lastDryRun?.finishedAt ?? null,
    lastFailureAt: latestFailure ? latestFailure.finishedAt ?? latestFailure.startedAt : null,
    lastFailureKind: latestFailure ? (latestFailure.status === 'STARTED' ? 'stuck' : 'failed') : null,
    stale: !lastRunAt || now - new Date(lastRunAt).getTime() > RETENTION_STALE_HOURS * 60 * 60 * 1000,
    staleAfterHours: RETENTION_STALE_HOURS,
  };
}
