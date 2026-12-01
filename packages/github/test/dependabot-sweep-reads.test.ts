import { describe, it, expect } from 'vitest';
import { aggregateCi, latestRuns, type CheckRun } from '../src/dependabot-sweep-reads.js';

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
});
