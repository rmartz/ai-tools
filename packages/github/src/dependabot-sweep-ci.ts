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
  output?: { title?: string | null; summary: string | null } | null;
}

/** One commit status from the combined-status read. */
export interface CommitStatus {
  state: string;
  description?: string | null;
  updated_at: string;
}

export interface CiSnapshot {
  ci: CiState;
  /** Names of the check-runs on the head commit. */
  checkNames: string[];
  /** The failed check-runs on the head commit (holds left out), with their output summary. */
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

const isFailedStatus = (s: CommitStatus) => s.state === 'failure' || s.state === 'error';

/**
 * Rewrite every red hold as the pending check it stands for, so all that reads
 * the snapshot (the CI state, the clocks, the failed checks) treats a hold posted
 * red and one posted pending alike. A hold is a failed check-run whose output
 * title, or a failed commit status whose description, contains `holdMatch`
 * (ignoring case). The conclusion alone never makes one: other apps use
 * `action_required` too. With no `holdMatch`, every failure is a failure.
 */
export function holdsAsPending(
  runs: readonly CheckRun[],
  statuses: readonly CommitStatus[],
  holdMatch: string | null,
): { runs: CheckRun[]; statuses: CommitStatus[] } {
  const wanted = holdMatch?.toLowerCase() ?? '';
  if (wanted.trim() === '') return { runs: [...runs], statuses: [...statuses] };
  const isHold = (text: string | null | undefined) => (text ?? '').toLowerCase().includes(wanted);
  return {
    runs: runs.map((r) =>
      isFailedRun(r) && isHold(r.output?.title)
        ? {
            ...r,
            status: 'in_progress',
            conclusion: null,
            started_at: r.started_at ?? r.completed_at,
            completed_at: null,
          }
        : r,
    ),
    statuses: statuses.map((s) =>
      isFailedStatus(s) && isHold(s.description) ? { ...s, state: 'pending' } : s,
    ),
  };
}

/** GitHub's own fold of a commit's statuses, or `null` when none was posted. */
export function combinedState(statuses: readonly CommitStatus[]): string | null {
  if (statuses.length === 0) return null;
  if (statuses.some(isFailedStatus)) return 'failure';
  return statuses.some((s) => s.state === 'pending') ? 'pending' : 'success';
}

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

const STATUS_PAGE_SIZE = 100;

/** The latest status of every context on `sha`, across pages, or `null` on a failed read. */
async function readStatuses(
  repo: string,
  sha: string,
  call: GhCallOptions,
): Promise<CommitStatus[] | null> {
  const all: CommitStatus[] = [];
  for (let page = 1; ; page++) {
    const read = await readJson<{ statuses: CommitStatus[] }>(
      `repos/${repo}/commits/${sha}/status?per_page=${STATUS_PAGE_SIZE}&page=${page}`,
      false,
      call,
    );
    if (read === null) return null;
    all.push(...read.statuses);
    if (read.statuses.length < STATUS_PAGE_SIZE) return all;
  }
}

/**
 * Read the CI snapshot of `sha`, or `null` on a failed read. `holdMatch` is the
 * text that marks a red check as a hold (see {@link holdsAsPending}).
 */
export async function readCi(
  repo: string,
  sha: string,
  holdMatch: string | null,
  call: GhCallOptions = {},
): Promise<CiSnapshot | null> {
  const raw = await readJson<{ check_runs: CheckRun[] }>(
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
    false,
    call,
  );
  const rawStatuses = await readStatuses(repo, sha, call);
  if (raw === null || rawStatuses === null) return null;
  const { runs, statuses } = holdsAsPending(latestRuns(raw.check_runs), rawStatuses, holdMatch);
  return {
    ci: aggregateCi(runs, combinedState(statuses)),
    checkNames: runs.map((r) => r.name),
    failedChecks: runs
      .filter(isFailedRun)
      .map((r) => ({ name: r.name, summary: r.output?.summary ?? '' })),
    ...ciClocks(runs, statuses),
  };
}
