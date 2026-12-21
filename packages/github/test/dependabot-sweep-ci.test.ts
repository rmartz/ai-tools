import { describe, it, expect } from 'vitest';
import {
  aggregateCi,
  ciClocks,
  combinedState,
  holdsAsPending,
  latestRuns,
  type CheckRun,
  type CommitStatus,
} from '../src/dependabot-sweep-ci.js';

const makeCheckRun = (over: Partial<CheckRun> = {}): CheckRun => ({
  id: 1,
  name: 'ci',
  status: 'completed',
  conclusion: 'success',
  ...over,
});

describe('latestRuns', () => {
  it('keeps only the newest run of each check name', () => {
    const runs = [
      makeCheckRun({ id: 1, conclusion: 'cancelled' }),
      makeCheckRun({ id: 2, conclusion: 'success' }),
    ];
    expect(latestRuns(runs).map((r) => r.id)).toEqual([2]);
  });

  it('keeps runs with different names', () => {
    const runs = [makeCheckRun({ id: 1 }), makeCheckRun({ id: 2, name: 'lint' })];
    expect(latestRuns(runs)).toHaveLength(2);
  });
});

describe('aggregateCi', () => {
  it('reports a failed check-run as failing', () => {
    const runs = [makeCheckRun(), makeCheckRun({ id: 2, name: 'lint', conclusion: 'failure' })];
    expect(aggregateCi(runs, null)).toBe('failing');
  });

  it('reports an in-progress check-run as pending', () => {
    expect(aggregateCi([makeCheckRun({ status: 'in_progress', conclusion: null })], null)).toBe(
      'pending',
    );
  });

  it('reports all-green check-runs as passing', () => {
    const runs = [makeCheckRun(), makeCheckRun({ id: 2, name: 'x', conclusion: 'skipped' })];
    expect(aggregateCi(runs, null)).toBe('passing');
  });

  it('reports no checks and no statuses as none', () => {
    expect(aggregateCi([], null)).toBe('none');
  });

  it('reports a failed commit status as failing', () => {
    expect(aggregateCi([makeCheckRun()], 'error')).toBe('failing');
  });

  it('reports an expired (stale) check-run as pending, not passing', () => {
    expect(aggregateCi([makeCheckRun({ conclusion: 'stale' })], null)).toBe('pending');
  });
});

describe('ciClocks', () => {
  const makeStatus = (state: string, updated_at: string) => ({ state, updated_at });

  it('starts the pending clock at a pending commit status', () => {
    const clocks = ciClocks([], [makeStatus('pending', '2026-11-29T11:58:00Z')]);
    expect(clocks.ciStartedAt).toBe('2026-11-29T11:58:00Z');
  });

  it('settles at the latest of check-runs and commit statuses', () => {
    const runs = [makeCheckRun({ completed_at: '2026-11-29T11:00:00Z' })];
    const clocks = ciClocks(runs, [makeStatus('success', '2026-11-29T11:59:00Z')]);
    expect(clocks.ciSettledAt).toBe('2026-11-29T11:59:00Z');
  });

  it('starts the pending clock at the newest running check-run', () => {
    const runs = [
      makeCheckRun({ id: 1, status: 'in_progress', started_at: '2026-11-29T09:00:00Z' }),
      makeCheckRun({ id: 2, name: 'b', status: 'queued', started_at: '2026-11-29T11:57:00Z' }),
    ];
    expect(ciClocks(runs, []).ciStartedAt).toBe('2026-11-29T11:57:00Z');
  });
});

describe('combinedState', () => {
  const makeStatuses = (...states: string[]): CommitStatus[] =>
    states.map((state) => ({ state, updated_at: '2026-11-29T11:00:00Z' }));

  it('reports null when no status was posted', () => {
    expect(combinedState([])).toBeNull();
  });

  it('lets an error outrank a pending status', () => {
    expect(combinedState(makeStatuses('success', 'pending', 'error'))).toBe('failure');
  });

  it('lets a pending status outrank a success', () => {
    expect(combinedState(makeStatuses('success', 'pending'))).toBe('pending');
  });

  it('reports all-green statuses as success', () => {
    expect(combinedState(makeStatuses('success', 'success'))).toBe('success');
  });
});

describe('holdsAsPending', () => {
  const HOLD = 'on hold for a person';
  const makeHeldRun = (over: Partial<CheckRun> = {}) =>
    makeCheckRun({
      conclusion: 'action_required',
      started_at: '2026-11-29T11:10:00Z',
      completed_at: '2026-11-29T11:20:00Z',
      output: { title: 'On Hold For A Person: sign-off', summary: '' },
      ...over,
    });
  const makeStatus = (over: Partial<CommitStatus> = {}): CommitStatus => ({
    state: 'failure',
    description: 'On Hold For A Person',
    updated_at: '2026-11-29T11:00:00Z',
    ...over,
  });

  it('rewrites a held check-run as one still running since it started', () => {
    expect(holdsAsPending([makeHeldRun()], [], HOLD).runs[0]).toMatchObject({
      status: 'in_progress',
      conclusion: null,
      started_at: '2026-11-29T11:10:00Z',
      completed_at: null,
    });
  });

  it('times a held check-run with no start from its completion', () => {
    const [run] = holdsAsPending([makeHeldRun({ started_at: null })], [], HOLD).runs;
    expect(run?.started_at).toBe('2026-11-29T11:20:00Z');
  });

  it('leaves an action_required check-run without the text alone', () => {
    const run = makeHeldRun({ output: { title: 'Configure the app', summary: HOLD } });
    expect(holdsAsPending([run], [], HOLD).runs).toEqual([run]);
  });

  it('leaves a check-run without output alone', () => {
    const run = makeHeldRun({ output: null });
    expect(holdsAsPending([run], [], HOLD).runs).toEqual([run]);
  });

  it('leaves a passing check-run whose title has the text alone', () => {
    const run = makeHeldRun({ conclusion: 'success' });
    expect(holdsAsPending([run], [], HOLD).runs).toEqual([run]);
  });

  it('rewrites a held commit status as pending', () => {
    expect(holdsAsPending([], [makeStatus()], HOLD).statuses[0]?.state).toBe('pending');
  });

  it('leaves a failed commit status without the text alone', () => {
    const status = makeStatus({ description: null });
    expect(holdsAsPending([], [status], HOLD).statuses).toEqual([status]);
  });

  it.each([null, '', ' '])('changes nothing when the hold text is %j', (holdMatch) => {
    const run = makeHeldRun();
    const status = makeStatus();
    expect(holdsAsPending([run], [status], holdMatch)).toEqual({
      runs: [run],
      statuses: [status],
    });
  });
});
