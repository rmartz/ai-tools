import { ghCall, type GhCallOptions } from './gh-call.js';
import { DEPENDABOT_LOGIN, readJson } from './dependabot-state.js';
import { readBehindBy } from './pr-refresh-reads.js';

/**
 * The GitHub reads behind the Dependabot sweep: one snapshot per open
 * Dependabot PR, taken fresh on every pass. Soft-fail like the rest of the
 * client: a PR whose snapshot cannot be read is reported, never acted on.
 */

/** Aggregate CI state of a head commit. `none` means no check or status reported. */
export type CiState = 'passing' | 'pending' | 'failing' | 'none';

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
  /** Files the PR changes. */
  paths: string[];
  ci: CiState;
  /** Names of every check-run on the head commit. */
  checkNames: string[];
  /** The failed check-runs on the head commit, with their output summary. */
  failedChecks: FailedCheck[];
  /** When the head commit was committed (ISO), or `''` when unknown. */
  headCommittedAt: string;
}

export interface FailedCheck {
  name: string;
  summary: string;
}

interface RawListPull {
  number: number;
  user: { login: string } | null;
}

interface RawSweepPull {
  number: number;
  title: string;
  body: string | null;
  head: { sha: string };
  base: { ref: string };
  labels: { name: string }[];
  auto_merge: unknown;
  mergeable: boolean | null;
}

interface RawCheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  output?: { summary: string | null } | null;
}

const isFailedRun = (r: RawCheckRun) =>
  r.status === 'completed' && FAILING_CONCLUSIONS.has(r.conclusion ?? '');

const FAILING_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
]);

/** Numbers of the repo's open PRs authored by Dependabot, ascending. */
export async function listOpenDependabotPrs(
  repo: string,
  call: GhCallOptions = {},
): Promise<number[] | null> {
  const pulls = await readJson<RawListPull[]>(
    `repos/${repo}/pulls?state=open&per_page=100`,
    true,
    call,
  );
  if (pulls === null) return null;
  return pulls
    .filter((p) => p.user?.login === DEPENDABOT_LOGIN)
    .map((p) => p.number)
    .sort((a, b) => a - b);
}

/**
 * Fold check-runs and the legacy combined status into one {@link CiState}.
 * `statusState` is `null` when no commit status was ever posted: GitHub reports
 * that case as `pending`, which would otherwise read as CI still running.
 */
export function aggregateCi(runs: readonly RawCheckRun[], statusState: string | null): CiState {
  if (runs.some(isFailedRun) || statusState === 'failure' || statusState === 'error')
    return 'failing';
  if (runs.some((r) => r.status !== 'completed') || statusState === 'pending') return 'pending';
  return runs.length === 0 && statusState === null ? 'none' : 'passing';
}

const REBASING_NOTICE = /Dependabot is (?:rebasing|recreating) this PR/i;

async function readCi(
  repo: string,
  sha: string,
  call: GhCallOptions,
): Promise<Pick<SweepPr, 'ci' | 'checkNames' | 'failedChecks'> | null> {
  const runs = await readJson<{ check_runs: RawCheckRun[] }>(
    `repos/${repo}/commits/${sha}/check-runs?per_page=100`,
    false,
    call,
  );
  const status = await readJson<{ state: string; statuses: unknown[] }>(
    `repos/${repo}/commits/${sha}/status`,
    false,
    call,
  );
  if (runs === null || status === null) return null;
  const statusState = status.statuses.length > 0 ? status.state : null;
  return {
    ci: aggregateCi(runs.check_runs, statusState),
    checkNames: runs.check_runs.map((r) => r.name),
    failedChecks: runs.check_runs
      .filter(isFailedRun)
      .map((r) => ({ name: r.name, summary: r.output?.summary ?? '' })),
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

async function readCommittedAt(repo: string, sha: string, call: GhCallOptions): Promise<string> {
  const out = await ghCall(
    { argv: ['gh', 'api', `repos/${repo}/commits/${sha}`, '--jq', '.commit.committer.date'] },
    null,
    call,
  );
  return out?.trim() ?? '';
}

/**
 * Read one PR's sweep snapshot, or `null` when any read fails. `pathCache`
 * keys changed files by head SHA, so a pass re-lists them only after a push.
 */
export async function readSweepPr(
  repo: string,
  pr: number,
  pathCache: Map<string, string[]>,
  call: GhCallOptions = {},
): Promise<SweepPr | null> {
  const raw = await readJson<RawSweepPull>(`repos/${repo}/pulls/${pr}`, false, call);
  if (!raw?.head?.sha || !raw.base?.ref) return null;
  const sha = raw.head.sha;
  const paths = pathCache.get(sha) ?? (await readPaths(repo, pr, call));
  if (paths === null) return null;
  pathCache.set(sha, paths);
  const ci = await readCi(repo, sha, call);
  if (ci === null) return null;
  return {
    number: raw.number,
    title: raw.title,
    headSha: sha,
    baseRef: raw.base.ref,
    labels: raw.labels.map((l) => l.name),
    armed: raw.auto_merge !== null && raw.auto_merge !== undefined,
    mergeable: raw.mergeable,
    rebasing: REBASING_NOTICE.test(raw.body ?? ''),
    paths,
    ...ci,
    headCommittedAt: await readCommittedAt(repo, sha, call),
  };
}

/** Commits the PR's head is behind its base, or `null` on failure. */
export function readSweepBehindBy(
  repo: string,
  pr: SweepPr,
  call: GhCallOptions = {},
): Promise<number | null> {
  return readBehindBy(repo, pr.baseRef, pr.headSha, call);
}
