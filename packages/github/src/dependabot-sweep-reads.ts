import { ghCall, type GhCallOptions } from './gh-call.js';
import { DEPENDABOT_LOGIN, readJson } from './dependabot-state.js';

/**
 * The GitHub reads behind the Dependabot sweep: one snapshot per open
 * Dependabot PR, taken fresh on every pass. Soft-fail like the rest of the
 * client: a PR whose snapshot cannot be read is reported, never acted on.
 */

/** Aggregate CI state of a head commit. `none` means no check or status reported. */
export type CiState = 'passing' | 'pending' | 'failing' | 'none';

export interface FailedCheck {
  name: string;
  summary: string;
}

export interface SweepPr {
  number: number;
  title: string;
  headSha: string;
  baseRef: string;
  labels: string[];
  /** GitHub-native auto-merge is armed (the `auto_merge` field, never a label). */
  armed: boolean;
  /** `false` on a merge conflict; `null` while GitHub is still computing it. */
  mergeable: boolean | null;
  /** Dependabot's body notice says it is rebasing or recreating the branch now. */
  rebasing: boolean;
  /** When the PR last changed (ISO): the clock for a rebasing notice that never clears. */
  updatedAt: string;
  /** Files the PR changes. */
  paths: string[];
  ci: CiState;
  /** Names of the check-runs on the head commit. */
  checkNames: string[];
  /** The failed check-runs on the head commit, with their output summary. */
  failedChecks: FailedCheck[];
  /** When the last check-run on the head finished (ISO), or `''` when none has. */
  ciSettledAt: string;
  /** When the newest still-running check-run started (ISO), or `''` when none runs. */
  ciStartedAt: string;
  /** When the head commit was committed (ISO), or `''` when unknown. */
  headCommittedAt: string;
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

/** What the open-PR list alone says about a PR: enough to park or skip it. */
export type ListedPr = Pick<
  SweepPr,
  'number' | 'title' | 'headSha' | 'baseRef' | 'labels' | 'armed' | 'rebasing' | 'updatedAt'
>;

interface RawPull {
  number: number;
  title: string;
  body: string | null;
  updated_at: string;
  user: { login: string } | null;
  head: { sha: string };
  base: { ref: string };
  labels: { name: string }[];
  auto_merge: unknown;
}

const FAILING_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
]);

const REBASING_NOTICE = /Dependabot is (?:rebasing|recreating) this PR/i;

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
  if (runs.some((r) => r.status !== 'completed') || statusState === 'pending') return 'pending';
  return runs.length === 0 && statusState === null ? 'none' : 'passing';
}

/**
 * The repo's open Dependabot PRs, ascending, from the list response alone (one
 * paginated call). The list carries everything but `mergeable`, so a parked or
 * unarmed PR needs no per-PR read.
 */
export async function listOpenDependabotPrs(
  repo: string,
  call: GhCallOptions = {},
): Promise<ListedPr[] | null> {
  const pulls = await readJson<RawPull[]>(
    `repos/${repo}/pulls?state=open&per_page=100`,
    true,
    call,
  );
  if (pulls === null) return null;
  return pulls
    .filter((p) => p.user?.login === DEPENDABOT_LOGIN && p.head?.sha && p.base?.ref)
    .map((p) => ({
      number: p.number,
      title: p.title,
      headSha: p.head.sha,
      baseRef: p.base.ref,
      labels: p.labels.map((l) => l.name),
      armed: p.auto_merge !== null && p.auto_merge !== undefined,
      rebasing: REBASING_NOTICE.test(p.body ?? ''),
      updatedAt: p.updated_at,
    }))
    .sort((a, b) => a.number - b.number);
}

async function readCi(
  repo: string,
  sha: string,
  call: GhCallOptions,
): Promise<Pick<
  SweepPr,
  'ci' | 'checkNames' | 'failedChecks' | 'ciSettledAt' | 'ciStartedAt'
> | null> {
  const raw = await readJson<{ check_runs: CheckRun[] }>(
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
    false,
    call,
  );
  const status = await readJson<{ state: string; statuses: unknown[] }>(
    `repos/${repo}/commits/${sha}/status`,
    false,
    call,
  );
  if (raw === null || status === null) return null;
  const runs = latestRuns(raw.check_runs);
  const statusState = status.statuses.length > 0 ? status.state : null;
  const completions = runs.flatMap((r) => (r.completed_at ? [r.completed_at] : [])).sort();
  const starts = runs
    .filter((r) => r.status !== 'completed')
    .flatMap((r) => (r.started_at ? [r.started_at] : []))
    .sort();
  return {
    ci: aggregateCi(runs, statusState),
    checkNames: runs.map((r) => r.name),
    failedChecks: runs
      .filter(isFailedRun)
      .map((r) => ({ name: r.name, summary: r.output?.summary ?? '' })),
    ciSettledAt: completions.at(-1) ?? '',
    ciStartedAt: starts.at(-1) ?? '',
  };
}

async function readPaths(repo: string, pr: number, call: GhCallOptions): Promise<string[] | null> {
  const files = await readJson<{ filename: string }[]>(
    `repos/${repo}/pulls/${pr}/files?per_page=100`,
    true,
    call,
  );
  return files === null ? null : files.map((f) => f.filename);
}

/** Per-head reads that never change for a SHA, kept across passes of one run. */
export interface ShaCache {
  paths: Map<string, string[]>;
  committedAt: Map<string, string>;
}

export function newShaCache(): ShaCache {
  return { paths: new Map(), committedAt: new Map() };
}

/** When the head commit was committed (ISO), or `null` on a failed read. */
export async function readCommittedAt(
  repo: string,
  sha: string,
  cache: ShaCache,
  call: GhCallOptions = {},
): Promise<string | null> {
  const cached = cache.committedAt.get(sha);
  if (cached !== undefined) return cached;
  const out = await ghCall(
    { argv: ['gh', 'api', `repos/${repo}/commits/${sha}`, '--jq', '.commit.committer.date'] },
    null,
    call,
  );
  const at = out?.trim();
  if (!at) return null;
  cache.committedAt.set(sha, at);
  return at;
}

/**
 * Complete an armed PR's snapshot (mergeable, changed files, CI, commit time),
 * or `null` when any read fails. Files and commit time are cached by head SHA.
 */
export async function readSweepPr(
  repo: string,
  listed: ListedPr,
  cache: ShaCache,
  call: GhCallOptions = {},
): Promise<SweepPr | null> {
  const sha = listed.headSha;
  const pull = await readJson<{ mergeable: boolean | null }>(
    `repos/${repo}/pulls/${listed.number}`,
    false,
    call,
  );
  if (pull === null) return null;
  const paths = cache.paths.get(sha) ?? (await readPaths(repo, listed.number, call));
  if (paths === null) return null;
  cache.paths.set(sha, paths);
  const ci = await readCi(repo, sha, call);
  const headCommittedAt = await readCommittedAt(repo, sha, cache, call);
  if (ci === null || headCommittedAt === null) return null;
  return { ...listed, mergeable: pull.mergeable, paths, ...ci, headCommittedAt };
}
