import type { GhCallOptions } from './gh-call.js';
import { buildConflictLanes, pickLeader } from './conflict-lanes.js';
import { refreshPr, type PrRefreshResult } from './pr-refresh.js';
import {
  listOpenDependabotPrs,
  readSweepBehindBy,
  readSweepPr,
  type SweepPr,
} from './dependabot-sweep-reads.js';
import {
  ACTIVE_STATUSES,
  classifyCurrent,
  classifyUnarmed,
  isParked,
  leaderRank,
  staleness,
  stalenessWithoutCompare,
  type Staleness,
  type SweepPolicy,
  type SweepStatus,
} from './dependabot-sweep-classify.js';

/**
 * One pass of the Dependabot sweep: read every open Dependabot PR, group the
 * armed ones into conflict lanes, refresh each stale lane leader, and report
 * where every PR stands. The sweep never arms, approves, reviews or merges:
 * arming belongs to the repo's automation, and the rest to the agent.
 */

export interface SweepPrReport {
  number: number;
  title: string;
  status: SweepStatus;
  reason: string;
  /** The lane leader an `awaiting-lane` PR waits behind. */
  leader?: number;
}

/** State carried between passes of one run. Never persisted. */
export interface SweepMemory {
  /** Changed files keyed by head SHA. */
  pathCache: Map<string, string[]>;
  /** When each armed, current, green PR was first seen so, keyed by PR. */
  greenSince: Map<number, { sha: string; at: number }>;
  /** The head each PR was last seen armed on. */
  armedHeads: Map<number, string>;
}

export function newSweepMemory(): SweepMemory {
  return { pathCache: new Map(), greenSince: new Map(), armedHeads: new Map() };
}

export interface SweepPassOptions extends GhCallOptions {
  policy: SweepPolicy;
  /** How long an armed, current, green PR may sit unmerged before it is reported stuck. */
  notMergingAfterMs: number;
  now?: () => Date;
}

export interface SweepPassResult {
  prs: SweepPrReport[];
  /** Some PR is in a state the sweep can still move without the agent. */
  active: boolean;
}

interface ArmedPr {
  pr: SweepPr;
  stale: Staleness;
  stuck: boolean;
}

const REFRESH_STATUS: Record<PrRefreshResult['outcome'], SweepStatus> = {
  'already-current': 'refreshing',
  'requested-rebase': 'refreshing',
  'requested-recreate': 'refreshing',
  updated: 'refreshing',
  pending: 'refreshing',
  escalate: 'needs-escalation',
  failed: 'needs-escalation',
  closed: 'closed',
  'closed-untracked': 'closed',
};

const report = (pr: SweepPr, status: SweepStatus, reason: string): SweepPrReport => ({
  number: pr.number,
  title: pr.title,
  status,
  reason,
});

function unarmedReport(pr: SweepPr, opts: SweepPassOptions, memory: SweepMemory, now: Date) {
  const status = classifyUnarmed(pr, opts.policy, now);
  const armedOn = memory.armedHeads.get(pr.number);
  if (armedOn !== undefined && armedOn !== pr.headSha) {
    return report(pr, status, `was armed on ${armedOn.slice(0, 7)}; a new head disarmed it`);
  }
  return report(
    pr,
    status,
    status === 'automation-pending'
      ? 'not armed yet; automation may still arm it'
      : 'not armed: needs agent review and approval',
  );
}

async function readArmed(
  repo: string,
  pr: SweepPr,
  opts: SweepPassOptions,
  memory: SweepMemory,
  now: number,
): Promise<ArmedPr | null> {
  memory.armedHeads.set(pr.number, pr.headSha);
  let behindBy = 0;
  if (stalenessWithoutCompare(pr, opts.policy) === undefined) {
    const read = await readSweepBehindBy(repo, pr, opts);
    if (read === null) return null;
    behindBy = read;
  }
  const stale = staleness(pr, opts.policy, behindBy);
  const green = stale === null && !pr.rebasing && (pr.ci === 'passing' || pr.ci === 'none');
  const seen = memory.greenSince.get(pr.number);
  if (!green) memory.greenSince.delete(pr.number);
  else if (seen?.sha !== pr.headSha) memory.greenSince.set(pr.number, { sha: pr.headSha, at: now });
  const since = memory.greenSince.get(pr.number);
  const stuck = since !== undefined && now - since.at >= opts.notMergingAfterMs;
  return { pr, stale, stuck };
}

async function actOnArmed(
  repo: string,
  armed: ArmedPr,
  leader: number | undefined,
  opts: SweepPassOptions,
): Promise<SweepPrReport> {
  const { pr, stale, stuck } = armed;
  if (stale === null) {
    const status = classifyCurrent(pr, stuck, opts.policy);
    const reason =
      status === 'needs-review'
        ? 'the armed change no longer matches the reviewed one: re-review and re-arm'
        : `current; CI ${pr.ci}${pr.rebasing ? '; Dependabot rebasing' : ''}`;
    return report(pr, status, reason);
  }
  if (pr.rebasing) return report(pr, 'refreshing', 'Dependabot is rebasing it');
  if (leader !== pr.number) {
    return { ...report(pr, 'awaiting-lane', `stale (${stale}); waits on #${leader}`), leader };
  }
  const result = await refreshPr(repo, pr.number, {
    cwd: opts.cwd,
    sleep: opts.sleep,
    now: opts.now,
  });
  // A lagging stale label on a branch that is in fact current: judge it by CI.
  const status =
    result.outcome === 'already-current'
      ? classifyCurrent(pr, stuck, opts.policy)
      : REFRESH_STATUS[result.outcome];
  return report(pr, status, `${result.outcome}: ${result.reason}`);
}

/** Run one sweep pass over `repo`, or `null` when the PR list cannot be read. */
export async function sweepPass(
  repo: string,
  opts: SweepPassOptions,
  memory: SweepMemory,
): Promise<SweepPassResult | null> {
  const numbers = await listOpenDependabotPrs(repo, opts);
  if (numbers === null) return null;
  const now = (opts.now ?? (() => new Date()))();
  const reports = new Map<number, SweepPrReport>();
  const armed: ArmedPr[] = [];

  for (const n of numbers) {
    const pr = await readSweepPr(repo, n, memory.pathCache, opts);
    const unreadable = {
      number: n,
      title: '',
      status: 'unreadable' as const,
      reason: 'read failed',
    };
    if (pr === null) reports.set(n, unreadable);
    else if (isParked(pr, opts.policy)) reports.set(n, report(pr, 'parked', 'parked by label'));
    else if (!pr.armed) reports.set(n, unarmedReport(pr, opts, memory, now));
    else {
      const read = await readArmed(repo, pr, opts, memory, now.getTime());
      if (read === null) reports.set(n, unreadable);
      else armed.push(read);
    }
  }

  const byNumber = new Map(armed.map((a) => [a.pr.number, a]));
  const lanes = buildConflictLanes(armed.map((a) => ({ number: a.pr.number, paths: a.pr.paths })));
  for (const lane of lanes) {
    const leader = pickLeader(lane, (n) => {
      const a = byNumber.get(n);
      return a ? leaderRank(a.pr, a.stale, a.stuck) : Number.MAX_SAFE_INTEGER;
    });
    for (const n of lane.members) {
      const a = byNumber.get(n);
      if (a) reports.set(n, await actOnArmed(repo, a, leader, opts));
    }
  }

  const prs = numbers.flatMap((n) => reports.get(n) ?? []);
  return { prs, active: prs.some((p) => ACTIVE_STATUSES.has(p.status)) };
}
