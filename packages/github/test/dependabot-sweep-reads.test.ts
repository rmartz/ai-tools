import { describe, it, expect } from 'vitest';
import { aggregateCi, ciClocks, latestRuns, type CheckRun } from '../src/dependabot-sweep-reads.js';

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
