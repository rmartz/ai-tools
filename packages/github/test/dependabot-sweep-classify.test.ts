import { describe, it, expect } from 'vitest';
import {
  classifyCurrent,
  classifyUnarmed,
  isParked,
  leaderRank,
  needsRereview,
  staleness,
  stalenessWithoutCompare,
  type SweepPolicy,
} from '../src/dependabot-sweep-classify.js';
import { aggregateCi, type SweepPr } from '../src/dependabot-sweep-reads.js';

const makePolicy = (over: Partial<SweepPolicy> = {}): SweepPolicy => ({
  parkLabels: [],
  staleLabels: [],
  staleCheck: null,
  automationGraceMs: 600_000,
  rereviewGate: null,
  ...over,
});

const makeSweepPr = (over: Partial<SweepPr> = {}): SweepPr => ({
  number: 7,
  title: 'Bump foo',
  headSha: 'abc1234',
  baseRef: 'main',
  labels: [],
  armed: true,
  mergeable: true,
  rebasing: false,
  paths: ['package.json'],
  ci: 'passing',
  checkNames: [],
  failedChecks: [],
  headCommittedAt: '2026-11-29T11:00:00Z',
  ...over,
});

const NOW = new Date('2026-11-29T12:00:00Z');

describe('isParked', () => {
  it('matches park labels ignoring case and space/hyphen', () => {
    const policy = makePolicy({ parkLabels: ['escalation needed'] });
    expect(isParked(makeSweepPr({ labels: ['Escalation-Needed'] }), policy)).toBe(true);
  });

  it('does not park a PR without a park label', () => {
    const policy = makePolicy({ parkLabels: ['blocked'] });
    expect(isParked(makeSweepPr({ labels: ['dependencies'] }), policy)).toBe(false);
  });
});

describe('stalenessWithoutCompare', () => {
  it('reports a merge conflict as stale', () => {
    expect(stalenessWithoutCompare(makeSweepPr({ mergeable: false }), makePolicy())).toBe(
      'conflict',
    );
  });

  it('reports a stale label as stale', () => {
    const policy = makePolicy({ staleLabels: ['update required'] });
    expect(stalenessWithoutCompare(makeSweepPr({ labels: ['update required'] }), policy)).toBe(
      'label',
    );
  });

  it('trusts the absent label when the stale check ran on the head', () => {
    const policy = makePolicy({ staleLabels: ['update required'], staleCheck: 'merge-safety' });
    expect(stalenessWithoutCompare(makeSweepPr({ checkNames: ['merge-safety'] }), policy)).toBe(
      null,
    );
  });

  it('defers to the compare API when nothing else decides', () => {
    expect(stalenessWithoutCompare(makeSweepPr(), makePolicy())).toBeUndefined();
  });
});

describe('staleness', () => {
  it('treats a behind branch as stale when only the compare decides', () => {
    expect(staleness(makeSweepPr(), makePolicy(), 2)).toBe('behind');
  });

  it('treats a branch at its base as current', () => {
    expect(staleness(makeSweepPr(), makePolicy(), 0)).toBe(null);
  });
});

describe('leaderRank', () => {
  it('ranks a rebasing PR ahead of a current one', () => {
    const rebasing = leaderRank(makeSweepPr({ rebasing: true }), 'behind', false);
    expect(rebasing).toBeLessThan(leaderRank(makeSweepPr(), null, false));
  });

  it('ranks a stale PR ahead of a current red one', () => {
    const stale = leaderRank(makeSweepPr(), 'behind', false);
    expect(stale).toBeLessThan(leaderRank(makeSweepPr({ ci: 'failing' }), null, false));
  });

  it('ranks a stuck PR last', () => {
    const stuck = leaderRank(makeSweepPr(), null, true);
    expect(stuck).toBeGreaterThan(leaderRank(makeSweepPr({ ci: 'failing' }), null, false));
  });
});

describe('classifyUnarmed', () => {
  it('waits on automation while the head is inside the grace window', () => {
    const pr = makeSweepPr({ armed: false, headCommittedAt: '2026-11-29T11:58:00Z' });
    expect(classifyUnarmed(pr, makePolicy(), NOW)).toBe('automation-pending');
  });

  it('hands the PR to the agent once the grace window passes', () => {
    const pr = makeSweepPr({ armed: false, headCommittedAt: '2026-11-29T11:00:00Z' });
    expect(classifyUnarmed(pr, makePolicy(), NOW)).toBe('needs-review');
  });

  it('hands the PR to the agent when the commit time is unknown', () => {
    const pr = makeSweepPr({ armed: false, headCommittedAt: '' });
    expect(classifyUnarmed(pr, makePolicy(), NOW)).toBe('needs-review');
  });
});

describe('classifyCurrent', () => {
  it('reports red CI as needing a fix', () => {
    expect(classifyCurrent(makeSweepPr({ ci: 'failing' }), false, makePolicy())).toBe('needs-fix');
  });

  it('reports running CI as waiting', () => {
    expect(classifyCurrent(makeSweepPr({ ci: 'pending' }), false, makePolicy())).toBe('waiting-ci');
  });

  it('reports a green PR as awaiting merge', () => {
    expect(classifyCurrent(makeSweepPr(), false, makePolicy())).toBe('awaiting-merge');
  });

  it('reports a green PR that has sat too long as not merging', () => {
    expect(classifyCurrent(makeSweepPr(), true, makePolicy())).toBe('not-merging');
  });
});

describe('needsRereview', () => {
  const gated = makePolicy({ rereviewGate: { check: 'policy', pattern: /\*\*auto-merge\*\*/ } });
  const failedPolicy = (summary: string) =>
    makeSweepPr({ ci: 'failing', failedChecks: [{ name: 'policy', summary }] });

  it('sends a PR whose gate finding failed back for review', () => {
    const pr = failedPolicy('- ❌ **auto-merge**: head changed');
    expect(classifyCurrent(pr, false, gated)).toBe('needs-review');
  });

  it('leaves another finding on the gate check as a fix', () => {
    expect(needsRereview(failedPolicy('- ❌ **title**: bad title'), gated)).toBe(false);
  });

  it('ignores the gate when the policy has none', () => {
    expect(needsRereview(failedPolicy('- ❌ **auto-merge**: head changed'), makePolicy())).toBe(
      false,
    );
  });
});

describe('aggregateCi', () => {
  const run = (status: string, conclusion: string | null) => ({ name: 'ci', status, conclusion });

  it('reports a failed check-run as failing', () => {
    expect(aggregateCi([run('completed', 'success'), run('completed', 'failure')], null)).toBe(
      'failing',
    );
  });

  it('reports an in-progress check-run as pending', () => {
    expect(aggregateCi([run('in_progress', null)], null)).toBe('pending');
  });

  it('reports all-green check-runs as passing', () => {
    expect(aggregateCi([run('completed', 'success'), run('completed', 'skipped')], null)).toBe(
      'passing',
    );
  });

  it('reports no checks and no statuses as none', () => {
    expect(aggregateCi([], null)).toBe('none');
  });

  it('reports a failed commit status as failing', () => {
    expect(aggregateCi([run('completed', 'success')], 'error')).toBe('failing');
  });
});
