import type { SweepPr } from './dependabot-sweep-reads.js';

/**
 * The pure decisions behind the Dependabot sweep: whether a PR is parked,
 * whether it is stale, whether it is stuck, how it ranks for its conflict
 * lane's lead, and what its status is. Every label and check name is supplied
 * by the caller: this package knows no consumer's labels. Nothing here keeps
 * state between passes, so a fresh process (`--once`) decides the same way.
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
  /**
   * A failed check-run whose output summary contains `text` means the armed
   * change is no longer the one that was reviewed: the PR goes back to the
   * agent for re-review and re-arming. `null` disables the test.
   */
  rereviewGate: { check: string; text: string } | null;
  /**
   * Text (matched ignoring case) that marks a red check as a merge hold: a failed
   * check-run whose output title, or a failed commit status whose description,
   * contains it counts as pending, never as red CI. Unset, `null` or blank: every red
   * check is red CI.
   */
  holdMatch?: string | null;
  /** How long an unarmed PR's head may wait for automation to arm it. */
  automationGraceMs: number;
  /** How long an armed, current, green PR may sit unmerged after CI settles. */
  notMergingAfterMs: number;
  /** How long an armed, current PR's CI may stay pending after its head was pushed. */
  ciStallMs: number;
}

export const SWEEP_STATUSES = [
  'parked',
  'automation-pending',
  'needs-review',
  'refreshing',
  'retrying',
  'cooling-down',
  'needs-escalation',
  'needs-fix',
  'waiting-ci',
  'awaiting-merge',
  'not-merging',
  'awaiting-lane',
  'closed',
] as const;
export type SweepStatus = (typeof SWEEP_STATUSES)[number];

/** Statuses the sweep can still move on its own; the loop runs while any remains. */
export const ACTIVE_STATUSES: ReadonlySet<SweepStatus> = new Set([
  'automation-pending',
  'refreshing',
  'retrying',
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

function hasAnyLabel(labels: readonly string[], wanted: readonly string[]): boolean {
  const set = new Set(wanted.map(normalizeLabel));
  return labels.some((l) => set.has(normalizeLabel(l)));
}

export function isParked(labels: readonly string[], policy: SweepPolicy): boolean {
  return hasAnyLabel(labels, policy.parkLabels);
}

/** The re-review gate failed on the head: the armed change needs the agent again. */
export function needsRereview(pr: SweepPr, policy: SweepPolicy): boolean {
  const gate = policy.rereviewGate;
  return (
    gate !== null &&
    pr.failedChecks.some((c) => c.name === gate.check && c.summary.includes(gate.text))
  );
}

/**
 * Whether staleness can be settled without the compare API. Returns the
 * verdict, or `undefined` when `behind_by` must be read to decide.
 */
export function stalenessWithoutCompare(pr: SweepPr, policy: SweepPolicy): Staleness | undefined {
  if (pr.mergeable === false) return 'conflict';
  if (hasAnyLabel(pr.labels, policy.staleLabels)) return 'label';
  if (policy.staleCheck !== null && pr.checkNames.includes(policy.staleCheck)) return null;
  return undefined;
}

/** Final staleness once `behindBy` (when it was needed) is known. */
export function staleness(pr: SweepPr, policy: SweepPolicy, behindBy: number): Staleness {
  const settled = stalenessWithoutCompare(pr, policy);
  if (settled !== undefined) return settled;
  return behindBy > 0 ? 'behind' : null;
}

const elapsed = (since: string, now: Date) => now.getTime() - Date.parse(since);

/**
 * An armed PR that has stopped moving, judged from GitHub's own timestamps so
 * it needs no memory of earlier passes:
 * - a rebasing notice that hasn't cleared within the stall limit of the PR's
 *   last update (Dependabot edits the body when it starts);
 * - CI still pending that long after the newest running check started (a hold,
 *   or a run that never got going), timed from the head commit when no run has;
 * - green yet unmerged well after CI settled (something else holds the merge).
 */
export function isStuck(pr: SweepPr, policy: SweepPolicy, now: Date): boolean {
  if (pr.rebasing) return elapsed(pr.updatedAt, now) >= policy.ciStallMs;
  if (pr.ci === 'failing') return false;
  if (pr.ci === 'pending') {
    return elapsed(pr.ciStartedAt || pr.headCommittedAt, now) >= policy.ciStallMs;
  }
  return elapsed(pr.ciSettledAt || pr.headCommittedAt, now) >= policy.notMergingAfterMs;
}

/**
 * Rank an armed PR for its lane's lead (lower leads). Work already in flight
 * finishes first, then a PR that can merge as it stands, then one a refresh
 * can move. A red or stuck PR leads only when nothing better is in the lane.
 */
export function leaderRank(pr: SweepPr, stale: Staleness, stuck: boolean): number {
  if (pr.rebasing) return stuck ? 4 : 0;
  if (stale !== null) return 2;
  if (stuck) return 4;
  return pr.ci === 'failing' ? 3 : 1;
}

/** An unarmed PR: automation may still arm it, or the agent must take it. */
export function classifyUnarmed(
  headCommittedAt: string,
  policy: SweepPolicy,
  now: Date,
): SweepStatus {
  return elapsed(headCommittedAt, now) < policy.automationGraceMs
    ? 'automation-pending'
    : 'needs-review';
}

/** An armed, current PR that isn't rebasing: its CI and the stuck timer decide. */
export function classifyCurrent(pr: SweepPr, stuck: boolean): SweepStatus {
  if (pr.ci === 'failing') return 'needs-fix';
  if (stuck) return 'not-merging';
  return pr.ci === 'pending' ? 'waiting-ci' : 'awaiting-merge';
}
