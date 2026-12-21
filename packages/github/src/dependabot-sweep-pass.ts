import type { GhCallOptions } from './gh-call.js';
import { buildConflictLanes } from './conflict-lanes.js';
import { readBehindBy } from './pr-refresh-reads.js';
import {
  listOpenDependabotPrs,
  newShaCache,
  readCommittedAt,
  readSweepPr,
  type ListedPr,
  type ShaCache,
  type SweepPr,
} from './dependabot-sweep-reads.js';
import {
  ACTIVE_STATUSES,
  classifyUnarmed,
  isParked,
  isStuck,
  needsRereview,
  staleness,
  stalenessWithoutCompare,
  type SweepPolicy,
  type SweepStatus,
} from './dependabot-sweep-classify.js';
import { actOnLane, report, type ArmedPr, type SweepPrReport } from './dependabot-sweep-lanes.js';

/**
 * One pass of the Dependabot sweep: read every open Dependabot PR, group the
 * armed ones into conflict lanes, refresh each stale lane leader, and report
 * where every PR stands. The sweep never arms, approves, reviews or merges:
 * arming belongs to the repo's automation or the approving agent, and the rest
 * to the agent.
 */

/**
 * What one run carries between passes: per-SHA read caches, plus two in-run
 * shortcuts keyed `<pr>@<sha>` that clear when the head moves. Every timer is
 * judged from GitHub state, so a fresh process (`--once`) reaches the same
 * statuses; it only spends the refresh calls these shortcuts save.
 */
export interface SweepMemory {
  cache: ShaCache;
  /** Heads whose refresh escalated: reported without another `refreshPr`. */
  escalated: Set<string>;
  /** Consecutive passes in which a head's read or refresh failed; cleared by a clean pass. */
  failures: Map<string, number>;
}

/** Consecutive failing passes on one head before it goes to the agent instead of retrying. */
export const MAX_FAILURES = 3;

export function newSweepMemory(): SweepMemory {
  return { cache: newShaCache(), escalated: new Set(), failures: new Map() };
}

export interface SweepPassOptions extends GhCallOptions {
  policy: SweepPolicy;
  now?: () => Date;
}

export interface SweepPassResult {
  prs: SweepPrReport[];
  /** Some PR is in a state the sweep can still move without the agent. */
  active: boolean;
}

const headKey = (pr: Pick<SweepPr, 'number' | 'headSha'>) => `${pr.number}@${pr.headSha}`;

const listedReport = (pr: ListedPr, status: SweepStatus, reason: string): SweepPrReport => ({
  number: pr.number,
  title: pr.title,
  status,
  reason,
});

/** Failure bookkeeping for one pass: counts carry over, but only for heads that failed again. */
class FailureTally {
  private readonly failed = new Set<string>();

  constructor(private readonly memory: SweepMemory) {}

  count(pr: Pick<SweepPr, 'number' | 'headSha'>): void {
    const key = headKey(pr);
    if (this.failed.has(key)) return;
    this.failed.add(key);
    this.memory.failures.set(key, (this.memory.failures.get(key) ?? 0) + 1);
  }

  /** Clear the count of every listed head that got through this pass without failing. */
  settle(listed: readonly ListedPr[]): void {
    for (const pr of listed) {
      const key = headKey(pr);
      const n = this.memory.failures.get(key) ?? 0;
      if (!this.failed.has(key) && n < MAX_FAILURES) this.memory.failures.delete(key);
    }
  }
}

async function unarmedReport(
  repo: string,
  pr: ListedPr,
  opts: SweepPassOptions,
  memory: SweepMemory,
  tally: FailureTally,
  now: Date,
): Promise<SweepPrReport> {
  const committedAt = await readCommittedAt(repo, pr.headSha, memory.cache, opts);
  if (committedAt === null) {
    tally.count(pr);
    return listedReport(pr, 'retrying', 'could not read the head commit');
  }
  const status = classifyUnarmed(committedAt, opts.policy, now);
  const reason =
    status === 'automation-pending'
      ? 'not armed yet; automation may still arm it'
      : 'not armed after the grace window; the agent decides';
  return listedReport(pr, status, reason);
}

/** Settle an armed PR's staleness, reading `behind_by` only when needed. */
async function readArmed(
  repo: string,
  pr: SweepPr,
  opts: SweepPassOptions,
  now: Date,
): Promise<ArmedPr | null> {
  let behindBy = 0;
  if (stalenessWithoutCompare(pr, opts.policy) === undefined) {
    const read = await readBehindBy(repo, pr.baseRef, pr.headSha, opts);
    if (read === null) return null;
    behindBy = read;
  }
  return { pr, stale: staleness(pr, opts.policy, behindBy), stuck: isStuck(pr, opts.policy, now) };
}

/** Run one sweep pass over `repo`, or `null` when the PR list cannot be read. */
export async function sweepPass(
  repo: string,
  opts: SweepPassOptions,
  memory: SweepMemory,
): Promise<SweepPassResult | null> {
  const listed = await listOpenDependabotPrs(repo, opts);
  if (listed === null) return null;
  const now = (opts.now ?? (() => new Date()))();
  const reports = new Map<number, SweepPrReport>();
  const armed: ArmedPr[] = [];
  const tally = new FailureTally(memory);
  let holdRefreshes = false;

  for (const pr of listed) {
    const failures = memory.failures.get(headKey(pr)) ?? 0;
    if (isParked(pr.labels, opts.policy)) {
      reports.set(pr.number, listedReport(pr, 'parked', 'parked by label'));
    } else if (failures >= MAX_FAILURES) {
      reports.set(pr.number, listedReport(pr, 'needs-escalation', `${failures} failed attempts`));
    } else if (!pr.armed) {
      reports.set(pr.number, await unarmedReport(repo, pr, opts, memory, tally, now));
    } else if (memory.escalated.has(headKey(pr))) {
      reports.set(
        pr.number,
        listedReport(pr, 'needs-escalation', 'refresh escalated on this head'),
      );
    } else {
      const full = await readSweepPr(repo, pr, memory.cache, opts.policy.holdMatch ?? null, opts);
      // The gate needs only the snapshot, so a later compare failure can't mask it.
      if (full !== null && needsRereview(full, opts.policy)) {
        const reason = 'the armed change no longer matches the reviewed one: re-review and re-arm';
        reports.set(pr.number, report(full, 'needs-review', reason));
        continue;
      }
      const read = full === null ? null : await readArmed(repo, full, opts, now);
      if (read === null) {
        tally.count(pr);
        holdRefreshes = true;
        reports.set(pr.number, listedReport(pr, 'retrying', 'could not read the PR'));
      } else armed.push(read);
    }
  }

  const byNumber = new Map(armed.map((a) => [a.pr.number, a]));
  const lanes = buildConflictLanes(armed.map((a) => ({ number: a.pr.number, paths: a.pr.paths })));
  const ctx = {
    cwd: opts.cwd,
    sleep: opts.sleep,
    now: opts.now,
    holdRefreshes,
    onEscalated: (pr: SweepPr) => memory.escalated.add(headKey(pr)),
    onFailed: (pr: SweepPr) => tally.count(pr),
  };
  for (const lane of lanes) {
    for (const r of await actOnLane(lane, byNumber, repo, ctx)) reports.set(r.number, r);
  }
  tally.settle(listed);

  const prs = listed.flatMap((pr) => reports.get(pr.number) ?? []);
  return { prs, active: prs.some((p) => ACTIVE_STATUSES.has(p.status)) };
}
