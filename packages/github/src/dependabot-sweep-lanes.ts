import type { GhCallOptions } from './gh-call.js';
import type { ConflictLane } from './conflict-lanes.js';
import { refreshPr, type PrRefreshResult } from './pr-refresh.js';
import type { SweepPr } from './dependabot-sweep-reads.js';
import {
  ACTIVE_STATUSES,
  classifyCurrent,
  leaderRank,
  type Staleness,
  type SweepStatus,
} from './dependabot-sweep-classify.js';

/**
 * Act on one conflict lane of armed PRs. Members are taken in leader-rank
 * order. The first member holds the lead: a current or rebasing leader makes
 * every stale member wait; a stale leader is refreshed. A refreshed leader keeps
 * the lead only while its outcome is still moving (an active status). When it
 * ends somewhere the sweep can't move (escalated, cooling down, closed, or found
 * current but red or stuck), the lead passes to the next member in the same pass, so one
 * stuck PR never holds a whole lane.
 */

export interface SweepPrReport {
  number: number;
  title: string;
  status: SweepStatus;
  reason: string;
  /** The lane leader an `awaiting-lane` PR waits behind. */
  leader?: number;
}

export interface ArmedPr {
  pr: SweepPr;
  stale: Staleness;
  stuck: boolean;
}

export interface LaneContext extends GhCallOptions {
  now?: () => Date;
  /** Some armed PR could not be read this pass: refresh nothing, retry next pass. */
  holdRefreshes: boolean;
  /** Called with each PR whose refresh escalated, so later passes skip it. */
  onEscalated: (pr: SweepPr) => void;
  /** Called with each PR whose refresh call failed, so repeated failures can be capped. */
  onFailed: (pr: SweepPr) => void;
}

const REFRESH_STATUS: Record<PrRefreshResult['outcome'], SweepStatus> = {
  'already-current': 'awaiting-merge',
  'requested-rebase': 'refreshing',
  'requested-recreate': 'refreshing',
  updated: 'refreshing',
  pending: 'refreshing',
  'cooling-down': 'cooling-down',
  // A failed call is transient (a gh hiccup, a post that didn't land): retry it.
  failed: 'retrying',
  escalate: 'needs-escalation',
  closed: 'closed',
  'closed-untracked': 'closed',
};

export const report = (pr: SweepPr, status: SweepStatus, reason: string): SweepPrReport => ({
  number: pr.number,
  title: pr.title,
  status,
  reason,
});

function currentReport({ pr, stuck }: ArmedPr): SweepPrReport {
  const status = classifyCurrent(pr, stuck);
  const reason =
    status === 'not-merging'
      ? `current but not merging (CI ${pr.ci}); something else holds it`
      : `current; CI ${pr.ci}`;
  return report(pr, status, reason);
}

async function refreshLeader(armed: ArmedPr, repo: string, ctx: LaneContext) {
  const { pr, stale } = armed;
  const result = await refreshPr(repo, pr.number, { cwd: ctx.cwd, sleep: ctx.sleep, now: ctx.now });
  // A lagging stale label on a branch that is in fact current: judge it as current.
  if (result.outcome === 'already-current') return currentReport(armed);
  if (result.outcome === 'escalate') ctx.onEscalated(pr);
  if (result.outcome === 'failed') ctx.onFailed(pr);
  return report(
    pr,
    REFRESH_STATUS[result.outcome],
    `stale (${stale}); ${result.outcome}: ${result.reason}`,
  );
}

/** Act on every member of `lane`, returning one report per member. */
export async function actOnLane(
  lane: ConflictLane,
  byNumber: ReadonlyMap<number, ArmedPr>,
  repo: string,
  ctx: LaneContext,
): Promise<SweepPrReport[]> {
  const ranked = lane.members
    .flatMap((n) => byNumber.get(n) ?? [])
    .map((a) => ({ a, rank: leaderRank(a.pr, a.stale, a.stuck) }))
    .sort((x, y) => x.rank - y.rank || x.a.pr.number - y.a.pr.number)
    .map((x) => x.a);
  const reports: SweepPrReport[] = [];
  let leader: number | undefined;
  for (const armed of ranked) {
    const { pr, stale, stuck } = armed;
    if (pr.rebasing && stuck) {
      // A notice that never cleared: report it, and let the lane move on without it.
      reports.push(report(pr, 'needs-escalation', "Dependabot's rebasing notice never cleared"));
    } else if (pr.rebasing) {
      leader ??= pr.number;
      reports.push(report(pr, 'refreshing', 'Dependabot is rebasing it'));
    } else if (stale === null) {
      leader ??= pr.number;
      reports.push(currentReport(armed));
    } else if (leader !== undefined) {
      reports.push({
        ...report(pr, 'awaiting-lane', `stale (${stale}); waits on #${leader}`),
        leader,
      });
    } else if (ctx.holdRefreshes) {
      leader = pr.number;
      reports.push(report(pr, 'retrying', `stale (${stale}); a lane read failed, retrying`));
    } else {
      const r = await refreshLeader(armed, repo, ctx);
      if (ACTIVE_STATUSES.has(r.status)) leader = pr.number;
      reports.push(r);
    }
  }
  return reports;
}
