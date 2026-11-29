import { describe, it, expect } from 'vitest';
import { buildConflictLanes, pickLeader } from '../src/conflict-lanes.js';

const makeMember = (number: number, ...paths: string[]) => ({ number, paths });

describe('buildConflictLanes', () => {
  it('puts PRs with disjoint files in separate lanes', () => {
    const lanes = buildConflictLanes([
      makeMember(3, '.github/workflows/ci.yml'),
      makeMember(5, 'package.json', 'pnpm-lock.yaml'),
    ]);
    expect(lanes.map((l) => l.members)).toEqual([[3], [5]]);
  });

  it('joins PRs that share a file into one lane', () => {
    const lanes = buildConflictLanes([
      makeMember(4, 'package.json', 'pnpm-lock.yaml'),
      makeMember(9, 'pnpm-lock.yaml', 'packages/a/package.json'),
    ]);
    expect(lanes).toEqual([{ members: [4, 9], sharedPaths: ['pnpm-lock.yaml'] }]);
  });

  it('joins PRs transitively through a middle PR', () => {
    const lanes = buildConflictLanes([
      makeMember(1, 'a'),
      makeMember(2, 'a', 'b'),
      makeMember(7, 'b'),
    ]);
    expect(lanes.map((l) => l.members)).toEqual([[1, 2, 7]]);
  });

  it('orders lanes by their lowest PR number', () => {
    const lanes = buildConflictLanes([makeMember(8, 'x'), makeMember(2, 'y'), makeMember(5, 'x')]);
    expect(lanes.map((l) => l.members)).toEqual([[2], [5, 8]]);
  });

  it('does not join a PR to itself through a duplicated path', () => {
    const lanes = buildConflictLanes([makeMember(6, 'a', 'a')]);
    expect(lanes).toEqual([{ members: [6], sharedPaths: [] }]);
  });
});

describe('pickLeader', () => {
  it('picks the lowest-ranked member', () => {
    const rank = (n: number) => (n === 9 ? 0 : 1);
    expect(pickLeader({ members: [4, 9], sharedPaths: [] }, rank)).toBe(9);
  });

  it('breaks rank ties by the lowest PR number', () => {
    expect(pickLeader({ members: [9, 4], sharedPaths: [] }, () => 1)).toBe(4);
  });
});
