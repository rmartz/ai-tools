import type { SweepPr } from './dependabot-sweep-reads.js';

/**
 * The pure decisions behind the Dependabot sweep: whether a PR is parked,
 * whether it is stale, how it ranks for its conflict lane's lead, and what its
 * status is once the pass has acted. Every label and check name is supplied by
 * the caller: this package knows no consumer's labels.
 */

export interface SweepPolicy {
  /** Labels that park a PR: the sweep leaves it alone and reports it. */
  parkLabels: readonly string[];
  /** Labels that mark a PR stale (e.g. a merge-safety verdict label). */
  staleLabels: readonly string[];
  /**
   * A check-run whose presence on the head makes `staleLabels` authoritative:
   * a PR carrying the check but none of the labels is current even when behind.
   * Without it (or when the check is absent) any `behind_by > 0` is stale.
   */
  staleCheck: string | null;
  /** How long an unarmed PR's head may wait for automation to arm it. */
  automationGraceMs: number;
  /**
   * A failed check-run whose output summary matches `pattern` means the armed
   * change is no longer the one that was reviewed: the PR goes back to the agent
   * for re-review and re-arming instead of a fix. `null` disables the test.
   */
  rereviewGate: { check: string; pattern: RegExp } | null;
}

export const SWEEP_STATUSES = [
  'parked',
  'automation-pending',
  'needs-review',
  'refreshing',
  'needs-escalation',
  'needs-fix',
  'waiting-ci',
  'awaiting-merge',
  'not-merging',
  'awaiting-lane',
  'closed',
  'unreadable',
] as const;
export type SweepStatus = (typeof SWEEP_STATUSES)[number];

/** Statuses the sweep can still move on its own; the loop runs while any remains. */
export const ACTIVE_STATUSES: ReadonlySet<SweepStatus> = new Set([
  'automation-pending',
  'refreshing',
  'waiting-ci',
  'awaiting-merge',
]);

/** Why a PR is stale, or `null` when it is current. */
export type Staleness = 'conflict' | 'label' | 'behind' | null;

/** Compare labels case-insensitively, treating spaces and hyphens alike. */
function normalizeLabel(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, ' ');
}

function hasAnyLabel(pr: SweepPr, labels: readonly string[]): boolean {
  const wanted = new Set(labels.map(normalizeLabel));
  return pr.labels.some((l) => wanted.has(normalizeLabel(l)));
}

export function isParked(pr: SweepPr, policy: SweepPolicy): boolean {
  return hasAnyLabel(pr, policy.parkLabels);
}

/**
 * Whether staleness can be settled without the compare API. Returns the
 * verdict, or `undefined` when `behind_by` must be read to decide.
 */
export function stalenessWithoutCompare(pr: SweepPr, policy: SweepPolicy): Staleness | undefined {
  if (pr.mergeable === false) return 'conflict';
  if (hasAnyLabel(pr, policy.staleLabels)) return 'label';
  if (policy.staleCheck !== null && pr.checkNames.includes(policy.staleCheck)) return null;
  return undefined;
}

/** Final staleness once `behindBy` (when it was needed) is known. */
export function staleness(pr: SweepPr, policy: SweepPolicy, behindBy: number): Staleness {
  const settled = stalenessWithoutCompare(pr, policy);
  if (settled !== undefined) return settled;
  return behindBy > 0 ? 'behind' : null;
}

/**
 * Rank an armed PR for its lane's lead (lower leads). Work already in flight
 * finishes first, then a PR that can merge as it stands, then one a refresh
 * can move. A red or stuck PR leads only when nothing better is in the lane.
 */
export function leaderRank(pr: SweepPr, stale: Staleness, stuck: boolean): number {
  if (pr.rebasing) return 0;
  if (stuck) return 4;
  if (stale !== null) return 2;
  return pr.ci === 'failing' ? 3 : 1;
}

/** An unarmed PR: automation may still arm it, or the agent must take it. */
export function classifyUnarmed(pr: SweepPr, policy: SweepPolicy, now: Date): SweepStatus {
  const committed = Date.parse(pr.headCommittedAt);
  if (Number.isNaN(committed)) return 'needs-review';
  return now.getTime() - committed < policy.automationGraceMs
    ? 'automation-pending'
    : 'needs-review';
}

/** The re-review gate failed on the head: the armed change needs the agent again. */
export function needsRereview(pr: SweepPr, policy: SweepPolicy): boolean {
  const gate = policy.rereviewGate;
  return (
    gate !== null &&
    pr.failedChecks.some((c) => c.name === gate.check && gate.pattern.test(c.summary))
  );
}

/** An armed PR that is current: its CI decides. */
export function classifyCurrent(pr: SweepPr, stuck: boolean, policy: SweepPolicy): SweepStatus {
  if (pr.rebasing) return 'refreshing';
  if (needsRereview(pr, policy)) return 'needs-review';
  if (pr.ci === 'failing') return 'needs-fix';
  if (pr.ci === 'pending') return 'waiting-ci';
  return stuck ? 'not-merging' : 'awaiting-merge';
}
