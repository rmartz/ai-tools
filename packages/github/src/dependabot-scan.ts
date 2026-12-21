import { realSleep, type GhCallOptions } from './gh-call.js';
import { readDependabotConfig } from './dependabot-config.js';
import { jobMatches, planTargets, type PlannedScan } from './dependabot-scan-plan.js';
import {
  countActiveScanRuns,
  isTerminalJobStatus,
  listScanRuns,
  readScanJob,
  startScan,
  type ScanJob,
} from './dependabot-scan-api.js';

/**
 * Scan a repo's `dependabot.yml` entries for new versions and wait for the
 * results: skip entries with a recent full scan, start one scan per remaining
 * entry, wait for those jobs, then wait for the follow-up jobs that rebuild open
 * PRs (which the first job doesn't list). A failure never throws: it lands in
 * `problems`, so a caller can report it and carry on with the PRs that are open.
 */

export type EntryOutcome = 'recent' | 'scanned' | 'errors' | 'refused' | 'started' | 'timeout';

export interface EntryReport {
  /** `<ecosystem> <directory>`, or `group <name>` for a multi-ecosystem group. */
  target: string;
  outcome: EntryOutcome;
  jobIds: number[];
  pullRequests: number[];
  errors: string[];
}

export type FollowUpOutcome = 'done' | 'timeout' | 'skipped';

export interface ScanProblem {
  target: string;
  error: string;
}

export interface ScanReport {
  entries: EntryReport[];
  followUps: FollowUpOutcome;
  problems: ScanProblem[];
}

export interface ScanOptions {
  /** Only entries with this `package-ecosystem`. */
  ecosystem?: string;
  /** Only entries that cover this directory. */
  directory?: string;
  /** Skip an entry fully scanned this recently (default 6 h). `0` scans every entry. */
  recentMs?: number;
  /** Wait for the jobs and the follow-ups (default `true`). */
  wait?: boolean;
  /** Limit for each of the two waits (default 20 min). */
  timeoutMs?: number;
  /** Poll interval (default 15 s). */
  intervalMs?: number;
  now?: () => number;
  call?: GhCallOptions;
}

export const DEFAULT_RECENT_MS = 6 * 3600_000;
/** A follow-up job can start just after the first one ends, so `0` must hold this many polls. */
export const FOLLOW_UP_SETTLE_POLLS = 2;

/**
 * The newest full scan of each target since `sinceIso` that counts as recent:
 * one still running, `completed` or `completed_with_errors` (it did its work and
 * would hit the same error again). `failed` and `cancelled` don't count.
 */
async function findRecent(
  repo: string,
  planned: PlannedScan[],
  sinceIso: string,
  call: GhCallOptions,
): Promise<Map<PlannedScan, ScanJob>> {
  const recent = new Map<PlannedScan, ScanJob>();
  const runs = (await listScanRuns(repo, sinceIso, call)) ?? [];
  for (const run of runs) {
    if (recent.size === planned.length) break;
    if (!run.full || run.jobId === null) continue;
    const job = await readScanJob(repo, run.jobId, call);
    if (job === null || job.status === 'failed' || job.status === 'cancelled') continue;
    for (const p of planned) if (!recent.has(p) && jobMatches(p, job)) recent.set(p, job);
  }
  return recent;
}

function jobErrors(job: ScanJob): string[] {
  return job.errors.length > 0 ? job.errors : [`job ${job.jobId} ${job.status}`];
}

/** Poll each job until it reaches a terminal status or the deadline passes. */
async function waitForJobs(
  repo: string,
  jobIds: number[],
  deadline: number,
  opts: { now: () => number; intervalMs: number; call: GhCallOptions },
): Promise<Map<number, ScanJob>> {
  const done = new Map<number, ScanJob>();
  const sleep = opts.call.sleep ?? realSleep;
  for (;;) {
    for (const id of jobIds) {
      if (done.has(id)) continue;
      const job = await readScanJob(repo, id, opts.call);
      if (job && isTerminalJobStatus(job.status)) done.set(id, job);
    }
    if (done.size === jobIds.length || opts.now() >= deadline) return done;
    await sleep(opts.intervalMs);
  }
}

/** Wait until no updater run is unfinished, for {@link FOLLOW_UP_SETTLE_POLLS} polls in a row. */
async function waitForFollowUps(
  repo: string,
  deadline: number,
  opts: { now: () => number; intervalMs: number; call: GhCallOptions },
): Promise<FollowUpOutcome> {
  const sleep = opts.call.sleep ?? realSleep;
  let idle = 0;
  for (;;) {
    const active = await countActiveScanRuns(repo, opts.call);
    idle = active === 0 ? idle + 1 : 0;
    if (idle >= FOLLOW_UP_SETTLE_POLLS) return 'done';
    if (opts.now() >= deadline) return 'timeout';
    await sleep(opts.intervalMs);
  }
}

function settle(p: PlannedScan, jobIds: number[], done: Map<number, ScanJob>): EntryReport {
  const jobs = jobIds.map((id) => done.get(id));
  const finished = jobs.filter((j): j is ScanJob => j !== undefined);
  const failed = finished.filter((j) => j.status !== 'completed');
  return {
    target: p.label,
    outcome: failed.length > 0 ? 'errors' : finished.length < jobs.length ? 'timeout' : 'scanned',
    jobIds,
    pullRequests: finished.flatMap((j) => j.pullRequests),
    errors: failed.flatMap(jobErrors),
  };
}

export async function scanDependabot(repo: string, opts: ScanOptions = {}): Promise<ScanReport> {
  const now = opts.now ?? Date.now;
  const call = opts.call ?? {};
  const wait = opts.wait ?? true;
  const timeoutMs = opts.timeoutMs ?? 20 * 60_000;
  const poll = { now, intervalMs: opts.intervalMs ?? 15_000, call };
  const recentMs = opts.recentMs ?? DEFAULT_RECENT_MS;
  const entries: EntryReport[] = [];

  const config = await readDependabotConfig(repo, call);
  const problems: ScanProblem[] =
    'error' in config ? [{ target: 'dependabot.yml', error: config.error }] : [];
  const planned = 'entries' in config ? planTargets(config.entries, opts) : [];
  if ('entries' in config && planned.length === 0) {
    problems.push({ target: 'dependabot.yml', error: 'no entry matches the filters' });
  }
  const recent =
    recentMs > 0
      ? await findRecent(repo, planned, new Date(now() - recentMs).toISOString(), call)
      : new Map<PlannedScan, ScanJob>();

  const started: { p: PlannedScan; jobIds: number[] }[] = [];
  for (const p of planned) {
    const job = recent.get(p);
    if (job) {
      const errors = job.status === 'completed_with_errors' ? jobErrors(job) : [];
      entries.push({
        target: p.label,
        outcome: 'recent',
        jobIds: [job.jobId],
        pullRequests: job.pullRequests,
        errors,
      });
      continue;
    }
    const result = await startScan(repo, p.target, call);
    if ('error' in result) {
      entries.push({
        target: p.label,
        outcome: 'refused',
        jobIds: [],
        pullRequests: [],
        errors: [result.error],
      });
    } else {
      started.push({ p, jobIds: result.jobIds });
    }
  }

  const allIds = started.flatMap((s) => s.jobIds);
  const done = wait
    ? await waitForJobs(repo, allIds, now() + timeoutMs, poll)
    : new Map<number, ScanJob>();
  for (const { p, jobIds } of started) {
    entries.push(
      wait
        ? settle(p, jobIds, done)
        : { target: p.label, outcome: 'started', jobIds, pullRequests: [], errors: [] },
    );
  }
  const followUps = wait ? await waitForFollowUps(repo, now() + timeoutMs, poll) : 'skipped';

  for (const e of entries) {
    if (e.outcome === 'timeout')
      problems.push({ target: e.target, error: `job ${e.jobIds.join(', ')} still running` });
    for (const error of e.errors) problems.push({ target: e.target, error });
  }
  if (followUps === 'timeout') problems.push({ target: 'follow-up jobs', error: 'still running' });
  return { entries, followUps, problems };
}
