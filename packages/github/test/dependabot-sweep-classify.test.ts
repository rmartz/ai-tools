import { describe, it, expect } from 'vitest';
import {
  classifyCurrent,
  classifyUnarmed,
  isParked,
  isStuck,
  leaderRank,
  needsRereview,
  staleness,
  stalenessWithoutCompare,
  type SweepPolicy,
} from '../src/dependabot-sweep-classify.js';
import type { SweepPr } from '../src/dependabot-sweep-reads.js';

const NOW = new Date('2026-11-29T12:00:00Z');

const makePolicy = (over: Partial<SweepPolicy> = {}): SweepPolicy => ({
  parkLabels: [],
  staleLabels: [],
  staleCheck: null,
  rereviewGate: null,
  holdMatch: null,
  automationGraceMs: 600_000,
  notMergingAfterMs: 300_000,
  ciStallMs: 3_600_000,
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
  ciSettledAt: '2026-11-29T11:59:00Z',
  ciStartedAt: '',
  updatedAt: '2026-11-29T11:55:00Z',
  headCommittedAt: '2026-11-29T11:50:00Z',
  ...over,
});

const makeGatedPr = (summary: string) =>
  makeSweepPr({ ci: 'failing', failedChecks: [{ name: 'policy', summary }] });

describe('isParked', () => {
  it('matches park labels ignoring case and space/hyphen', () => {
    const policy = makePolicy({ parkLabels: ['escalation needed'] });
    expect(isParked(['Escalation-Needed'], policy)).toBe(true);
  });

  it('does not park a PR without a park label', () => {
    expect(isParked(['dependencies'], makePolicy({ parkLabels: ['blocked'] }))).toBe(false);
  });
});

describe('needsRereview', () => {
  const gated = makePolicy({ rereviewGate: { check: 'policy', text: '❌ **auto-merge**' } });

  it('fires when the gate check failed with the gate text', () => {
    expect(needsRereview(makeGatedPr('- ❌ **auto-merge**: head changed'), gated)).toBe(true);
  });

  it('ignores another finding on the gate check', () => {
    expect(needsRereview(makeGatedPr('- ❌ **title**: bad title'), gated)).toBe(false);
  });

  it('ignores the gate when the policy has none', () => {
    expect(needsRereview(makeGatedPr('- ❌ **auto-merge**: x'), makePolicy())).toBe(false);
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

describe('isStuck', () => {
  it('does not flag a green PR whose CI just settled', () => {
    expect(isStuck(makeSweepPr(), makePolicy(), NOW)).toBe(false);
  });

  it('flags a green PR left unmerged long after CI settled', () => {
    const pr = makeSweepPr({ ciSettledAt: '2026-11-29T11:00:00Z' });
    expect(isStuck(pr, makePolicy(), NOW)).toBe(true);
  });

  it('times a PR with no checks from its head commit', () => {
    const pr = makeSweepPr({
      ci: 'none',
      ciSettledAt: '',
      headCommittedAt: '2026-11-29T11:00:00Z',
    });
    expect(isStuck(pr, makePolicy(), NOW)).toBe(true);
  });

  it('flags CI pending far past the stall limit', () => {
    const pr = makeSweepPr({ ci: 'pending', headCommittedAt: '2026-11-29T10:00:00Z' });
    expect(isStuck(pr, makePolicy(), NOW)).toBe(true);
  });

  it('does not flag CI pending within the stall limit', () => {
    expect(isStuck(makeSweepPr({ ci: 'pending' }), makePolicy(), NOW)).toBe(false);
  });

  it('times pending CI from when the run started, not the old head', () => {
    const pr = makeSweepPr({
      ci: 'pending',
      ciStartedAt: '2026-11-29T11:58:00Z',
      headCommittedAt: '2026-11-29T08:00:00Z',
    });
    expect(isStuck(pr, makePolicy(), NOW)).toBe(false);
  });

  it('flags a rebasing notice left long past the stall limit', () => {
    const pr = makeSweepPr({ rebasing: true, updatedAt: '2026-11-29T10:00:00Z' });
    expect(isStuck(pr, makePolicy(), NOW)).toBe(true);
  });

  it('does not flag a rebase that started recently', () => {
    expect(isStuck(makeSweepPr({ rebasing: true }), makePolicy(), NOW)).toBe(false);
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

  it('ranks a stale PR as refreshable even when its timer ran out', () => {
    expect(leaderRank(makeSweepPr(), 'behind', true)).toBe(
      leaderRank(makeSweepPr(), 'behind', false),
    );
  });

  it('ranks a stuck rebase last', () => {
    const stuckRebase = leaderRank(makeSweepPr({ rebasing: true }), 'behind', true);
    expect(stuckRebase).toBeGreaterThan(leaderRank(makeSweepPr({ ci: 'failing' }), null, false));
  });
});

describe('classifyUnarmed', () => {
  it('waits on automation while the head is inside the grace window', () => {
    expect(classifyUnarmed('2026-11-29T11:58:00Z', makePolicy(), NOW)).toBe('automation-pending');
  });

  it('hands the PR to the agent once the grace window passes', () => {
    expect(classifyUnarmed('2026-11-29T11:00:00Z', makePolicy(), NOW)).toBe('needs-review');
  });
});

describe('classifyCurrent', () => {
  it('reports red CI as needing a fix', () => {
    expect(classifyCurrent(makeSweepPr({ ci: 'failing' }), false)).toBe('needs-fix');
  });

  it('reports running CI as waiting', () => {
    expect(classifyCurrent(makeSweepPr({ ci: 'pending' }), false)).toBe('waiting-ci');
  });

  it('reports a green PR as awaiting merge', () => {
    expect(classifyCurrent(makeSweepPr(), false)).toBe('awaiting-merge');
  });

  it('reports a stuck PR as not merging', () => {
    expect(classifyCurrent(makeSweepPr(), true)).toBe('not-merging');
  });
});
