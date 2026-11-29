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
} from './dependabot-sweep-classify.js';
import { actOnLane, report, type ArmedPr, type SweepPrReport } from './dependabot-sweep-lanes.js';

/**
 * One pass of the Dependabot sweep: read every open Dependabot PR, group the
 * armed ones into conflict lanes, refresh each stale lane leader, and report
 * where every PR stands. The sweep never arms, approves, reviews or merges:
 * arming belongs to the repo's automation or the approving agent, and the rest
 * to the agent.
 */

/** Caches carried between passes of one run. Decisions never depend on them. */
export interface SweepMemory {
  cache: ShaCache;
  /** `<pr>@<sha>` keys whose refresh escalated: skipped until the head moves. */
  escalated: Set<string>;
}

export function newSweepMemory(): SweepMemory {
  return { cache: newShaCache(), escalated: new Set() };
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

const escalationKey = (pr: Pick<SweepPr, 'number' | 'headSha'>) => `${pr.number}@${pr.headSha}`;

const retrying = (pr: ListedPr, reason: string): SweepPrReport => ({
  number: pr.number,
  title: pr.title,
  status: 'retrying',
  reason,
});

async function unarmedReport(
  repo: string,
  pr: ListedPr,
  opts: SweepPassOptions,
  memory: SweepMemory,
  now: Date,
): Promise<SweepPrReport> {
  const committedAt = await readCommittedAt(repo, pr.headSha, memory.cache, opts);
  if (committedAt === null) return retrying(pr, 'could not read the head commit');
  const status = classifyUnarmed(committedAt, opts.policy, now);
  const reason =
    status === 'automation-pending'
      ? 'not armed yet; automation may still arm it'
      : 'not armed: needs agent review (and arming on approval)';
  return { number: pr.number, title: pr.title, status, reason };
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
  const stale = staleness(pr, opts.policy, behindBy);
  return { pr, stale, stuck: stale === null && isStuck(pr, opts.policy, now) };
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
  let holdRefreshes = false;

  for (const pr of listed) {
    if (isParked(pr.labels, opts.policy)) {
      const parked = { number: pr.number, title: pr.title, status: 'parked' as const };
      reports.set(pr.number, { ...parked, reason: 'parked by label' });
      continue;
    }
    if (!pr.armed) {
      reports.set(pr.number, await unarmedReport(repo, pr, opts, memory, now));
      continue;
    }
    const full = await readSweepPr(repo, pr, memory.cache, opts);
    const read = full === null ? null : await readArmed(repo, full, opts, now);
    if (full === null || read === null) {
      holdRefreshes = true;
      reports.set(pr.number, retrying(pr, 'could not read the PR'));
    } else if (needsRereview(full, opts.policy)) {
      const reason = 'the armed change no longer matches the reviewed one: re-review and re-arm';
      reports.set(pr.number, report(full, 'needs-review', reason));
    } else if (memory.escalated.has(escalationKey(full))) {
      reports.set(pr.number, report(full, 'needs-escalation', 'refresh escalated on this head'));
    } else armed.push(read);
  }

  const byNumber = new Map(armed.map((a) => [a.pr.number, a]));
  const lanes = buildConflictLanes(armed.map((a) => ({ number: a.pr.number, paths: a.pr.paths })));
  const ctx = {
    cwd: opts.cwd,
    sleep: opts.sleep,
    now: opts.now,
    holdRefreshes,
    onEscalated: (pr: SweepPr) => memory.escalated.add(escalationKey(pr)),
  };
  for (const lane of lanes) {
    for (const r of await actOnLane(lane, byNumber, repo, ctx)) reports.set(r.number, r);
  }

  const prs = listed.flatMap((pr) => reports.get(pr.number) ?? []);
  return { prs, active: prs.some((p) => ACTIVE_STATUSES.has(p.status)) };
}
