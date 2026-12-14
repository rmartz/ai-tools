import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SweepPr } from '../src/dependabot-sweep-reads.js';
import type { ArmedPr, LaneContext } from '../src/dependabot-sweep-lanes.js';

// `refreshPr` is the lane's only side effect: control its outcome per PR.
const refreshPr = vi.fn();
vi.mock('../src/pr-refresh.js', () => ({ refreshPr }));

const { actOnLane } = await import('../src/dependabot-sweep-lanes.js');

const makeSweepPr = (number: number, over: Partial<SweepPr> = {}): SweepPr => ({
  number,
  title: `Bump ${number}`,
  headSha: `sha${number}`,
  baseRef: 'main',
  labels: [],
  armed: true,
  mergeable: true,
  rebasing: false,
  paths: ['package.json'],
  ci: 'passing',
  checkNames: [],
  failedChecks: [],
  ciSettledAt: '2026-11-29T11:59:00Z',
  ciStartedAt: '',
  updatedAt: '2026-11-29T11:55:00Z',
  headCommittedAt: '2026-11-29T11:50:00Z',
  ...over,
});

const makeArmed = (number: number, over: Partial<ArmedPr> = {}): ArmedPr => ({
  pr: makeSweepPr(number),
  stale: 'behind',
  stuck: false,
  ...over,
});

const makeContext = (over: Partial<LaneContext> = {}): LaneContext => ({
  holdRefreshes: false,
  onEscalated: () => {},
  onFailed: () => {},
  ...over,
});

function run(members: ArmedPr[], ctx = makeContext()) {
  const byNumber = new Map(members.map((a) => [a.pr.number, a]));
  const lane = { members: members.map((a) => a.pr.number), sharedPaths: ['package.json'] };
  return actOnLane(lane, byNumber, 'o/r', ctx);
}

/** Route `refreshPr` outcomes by PR number. */
function outcomes(byPr: Record<number, string>): void {
  refreshPr.mockImplementation(async (_repo: string, pr: number) => ({
    outcome: byPr[pr] ?? 'requested-rebase',
    reason: 'test',
  }));
}

beforeEach(() => {
  refreshPr.mockReset();
});

describe('actOnLane', () => {
  it('passes the lead to the next stale PR when the leader escalates', async () => {
    outcomes({ 4: 'escalate' });
    await run([makeArmed(4), makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([4, 9]);
  });

  it('reports the escalated leader so later passes can skip it', async () => {
    outcomes({ 4: 'escalate' });
    const onEscalated = vi.fn();
    await run([makeArmed(4), makeArmed(9)], makeContext({ onEscalated }));
    expect(onEscalated.mock.calls.map(([pr]) => (pr as SweepPr).number)).toEqual([4]);
  });

  it('retries a leader whose refresh failed instead of escalating it', async () => {
    outcomes({ 4: 'failed' });
    const [leader] = await run([makeArmed(4), makeArmed(9)]);
    expect(leader?.status).toBe('retrying');
  });

  it('passes the lead on when the leader turns out closed', async () => {
    outcomes({ 4: 'closed-untracked' });
    await run([makeArmed(4), makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([4, 9]);
  });

  it('passes the lead on while the leader is cooling down', async () => {
    outcomes({ 4: 'cooling-down' });
    await run([makeArmed(4), makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([4, 9]);
  });

  it('passes the lead on when an already-current leader is stuck', async () => {
    outcomes({ 4: 'already-current' });
    await run([makeArmed(4, { stale: 'label', stuck: true }), makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([4, 9]);
  });

  it('counts a failed refresh so repeated failures can be capped', async () => {
    outcomes({ 4: 'failed' });
    const onFailed = vi.fn();
    await run([makeArmed(4)], makeContext({ onFailed }));
    expect(onFailed).toHaveBeenCalledOnce();
  });

  it('judges an already-current refresh by CI instead of waiting forever', async () => {
    outcomes({ 4: 'already-current' });
    const [leader] = await run([makeArmed(4, { stale: 'label' })]);
    expect(leader?.status).toBe('awaiting-merge');
  });

  it('reports a held already-current PR as not merging', async () => {
    outcomes({ 4: 'already-current' });
    const [leader] = await run([makeArmed(4, { stale: 'label', stuck: true })]);
    expect(leader?.status).toBe('not-merging');
  });

  it('escalates a rebasing notice that never cleared and refreshes past it', async () => {
    outcomes({});
    const stuckRebase = makeArmed(4, { pr: makeSweepPr(4, { rebasing: true }), stuck: true });
    await run([stuckRebase, makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([9]);
  });

  it('refreshes nothing while a read in the pass failed', async () => {
    await run([makeArmed(4)], makeContext({ holdRefreshes: true }));
    expect(refreshPr).not.toHaveBeenCalled();
  });

  it('lets a stale PR lead past a stuck current one', async () => {
    outcomes({});
    await run([makeArmed(4, { stale: null, stuck: true }), makeArmed(9)]);
    expect(refreshPr.mock.calls.map(([, pr]) => pr)).toEqual([9]);
  });

  it('holds stale PRs behind a current leader', async () => {
    const reports = await run([makeArmed(4, { stale: null }), makeArmed(9)]);
    expect(reports.find((r) => r.number === 9)).toMatchObject({
      status: 'awaiting-lane',
      leader: 4,
    });
  });
});
