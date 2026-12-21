import { ghCall, type GhCallOptions } from './gh-call.js';
import { bodyRebaseMarker, DEPENDABOT_LOGIN, readJson } from './dependabot-state.js';
import { readPrRefreshState } from './pr-refresh-reads.js';
import { readCi, type CiSnapshot } from './dependabot-sweep-ci.js';

/**
 * The GitHub reads behind the Dependabot sweep: one snapshot per open
 * Dependabot PR, taken fresh on every pass. Soft-fail like the rest of the
 * client: a PR whose snapshot cannot be read is reported, never acted on.
 */

export interface SweepPr extends CiSnapshot {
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
  /** When the head commit was committed (ISO). */
  headCommittedAt: string;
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
      rebasing: bodyRebaseMarker(p.body ?? '') === 'in_progress',
      updatedAt: p.updated_at,
    }))
    .sort((a, b) => a.number - b.number);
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
 * or `null` when any read fails or the head moved since the list was read.
 * Files and commit time are cached by head SHA.
 *
 * The files endpoint and `mergeable` describe the PR's live head, while CI and
 * the cache key use the listed one. So files are read first and the PR second:
 * if Dependabot pushed in between (or before), the PR read shows a different
 * head, and the snapshot is dropped for this pass rather than mixing two heads.
 */
export async function readSweepPr(
  repo: string,
  listed: ListedPr,
  cache: ShaCache,
  holdMatch: string | undefined,
  call: GhCallOptions = {},
): Promise<SweepPr | null> {
  const sha = listed.headSha;
  const paths = cache.paths.get(sha) ?? (await readPaths(repo, listed.number, call));
  if (paths === null) return null;
  const pull = await readPrRefreshState(repo, String(listed.number), call);
  if (pull?.headSha !== sha || pull.state !== 'open') return null;
  cache.paths.set(sha, paths);
  const ci = await readCi(repo, sha, holdMatch, call);
  const headCommittedAt = await readCommittedAt(repo, sha, cache, call);
  if (ci === null || headCommittedAt === null) return null;
  return { ...listed, mergeable: pull.mergeable, paths, ...ci, headCommittedAt };
}
