import type { GhCallOptions } from './gh-call.js';
import { readJson } from './dependabot-state.js';
import { isCheckRunPending } from './merge-safety-state.js';

/**
 * The sweep's CI read of one head commit: its check-runs and legacy commit
 * statuses, folded into one state, the failed checks (for the re-review gate),
 * and the two clocks the stateless stuck timers run on.
 */

/** Aggregate CI state of a head commit. `none` means no check or status reported. */
export type CiState = 'passing' | 'pending' | 'failing' | 'none';

export interface FailedCheck {
  name: string;
  summary: string;
}

/** The check-run fields the sweep reads. */
export interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  output?: { summary: string | null } | null;
}

/** One commit status from the combined-status read. */
export interface CommitStatus {
  state: string;
  updated_at: string;
}

export interface CiSnapshot {
  ci: CiState;
  /** Names of the check-runs on the head commit. */
  checkNames: string[];
  /** The failed check-runs on the head commit, with their output summary. */
  failedChecks: FailedCheck[];
  /** When the last check-run finished or commit status settled (ISO), or `''`. */
  ciSettledAt: string;
  /** When the newest unsettled check-run started or status went pending (ISO), or `''`. */
  ciStartedAt: string;
}

const FAILING_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
]);

const isFailedRun = (r: CheckRun) =>
  r.status === 'completed' && FAILING_CONCLUSIONS.has(r.conclusion ?? '');

/**
 * Keep only the newest run of each check name. A re-run or a superseded
 * workflow leaves the older run on the commit (often `cancelled`), and GitHub's
 * own merge box judges a check by its latest run.
 */
export function latestRuns(runs: readonly CheckRun[]): CheckRun[] {
  const newest = new Map<string, CheckRun>();
  for (const run of runs) {
    const seen = newest.get(run.name);
    if (seen === undefined || run.id > seen.id) newest.set(run.name, run);
  }
  return [...newest.values()];
}

/**
 * Fold the latest check-runs and the legacy combined status into one
 * {@link CiState}. `statusState` is `null` when no commit status was ever
 * posted: GitHub reports that case as `pending`, which would otherwise read as
 * CI still running.
 */
export function aggregateCi(runs: readonly CheckRun[], statusState: string | null): CiState {
  if (runs.some(isFailedRun) || statusState === 'failure' || statusState === 'error')
    return 'failing';
  if (runs.some(isCheckRunPending) || statusState === 'pending') return 'pending';
  return runs.length === 0 && statusState === null ? 'none' : 'passing';
}

/**
 * The two CI clocks, from check-runs and commit statuses alike: when the newest
 * unsettled check started (a pending status counts from its last update), and
 * when the last settled one finished.
 */
export function ciClocks(
  runs: readonly CheckRun[],
  statuses: readonly CommitStatus[],
): Pick<CiSnapshot, 'ciSettledAt' | 'ciStartedAt'> {
  const newest = (times: (string | null | undefined)[]) =>
    times
      .flatMap((t) => (t ? [t] : []))
      .sort()
      .at(-1) ?? '';
  return {
    ciStartedAt: newest([
      ...runs.filter((r) => r.status !== 'completed').map((r) => r.started_at),
      ...statuses.filter((s) => s.state === 'pending').map((s) => s.updated_at),
    ]),
    ciSettledAt: newest([
      ...runs.map((r) => r.completed_at),
      ...statuses.filter((s) => s.state !== 'pending').map((s) => s.updated_at),
    ]),
  };
}

/** Read the CI snapshot of `sha`, or `null` on a failed read. */
export async function readCi(
  repo: string,
  sha: string,
  call: GhCallOptions = {},
): Promise<CiSnapshot | null> {
  const raw = await readJson<{ check_runs: CheckRun[] }>(
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
    false,
    call,
  );
  const status = await readJson<{ state: string; statuses: CommitStatus[] }>(
    `repos/${repo}/commits/${sha}/status`,
    false,
    call,
  );
  if (raw === null || status === null) return null;
  const runs = latestRuns(raw.check_runs);
  return {
    ci: aggregateCi(runs, status.statuses.length > 0 ? status.state : null),
    checkNames: runs.map((r) => r.name),
    failedChecks: runs
      .filter(isFailedRun)
      .map((r) => ({ name: r.name, summary: r.output?.summary ?? '' })),
    ...ciClocks(runs, status.statuses),
  };
}
