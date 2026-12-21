import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CheckRun, CommitStatus } from '../src/dependabot-sweep-ci.js';
import type { SweepPassOptions } from '../src/dependabot-sweep-pass.js';

// `gh` is a real-world boundary — mock the runtime so the test is hermetic.
const boundedRun = vi.fn();
vi.mock('@rmartz/agent-runtime', () => ({ boundedRun }));

const { sweepPass, newSweepMemory, MAX_FAILURES } = await import('../src/dependabot-sweep-pass.js');
const { sweepDependabot } = await import('../src/dependabot-sweep.js');

const NOW = new Date('2026-11-29T12:00:00Z');
const OLD_COMMIT = '2026-11-29T10:00:00Z';
const GREEN: CheckRun[] = [
  {
    id: 1,
    name: 'ci',
    status: 'completed',
    conclusion: 'success',
    completed_at: '2026-11-29T11:59:00Z',
  },
];

const ok = (stdout: unknown) => ({
  stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
  stderr: '',
  code: 0,
  timedOut: false,
});
const fail = { stdout: '', stderr: 'boom', code: 1, timedOut: false };

const makePull = (number: number, over: Record<string, unknown> = {}) => ({
  number,
  title: `Bump dep ${number}`,
  state: 'open',
  merged: false,
  user: { login: 'dependabot[bot]' },
  body: 'Bumps a dependency.',
  head: { sha: `sha${number}` },
  base: { ref: 'main' },
  labels: [],
  auto_merge: { merge_method: 'squash' },
  updated_at: '2026-11-29T11:55:00Z',
  mergeable: true,
  ...over,
});

interface Fixture {
  pull: ReturnType<typeof makePull>;
  files?: string[];
  behindBy?: number;
  checkRuns?: CheckRun[];
  statuses?: CommitStatus[];
}

/**
 * Route each `gh api` call by its `repos/...` path. Keys are tried most specific
 * first, so `pulls/7/files` never falls through to `pulls/7`.
 */
function routeRepo(fixtures: Fixture[]): void {
  const routes: [string, unknown][] = [['pulls?state=open', fixtures.map((f) => f.pull)]];
  for (const fixture of fixtures) {
    const { pull, files = ['a'], behindBy = 0, checkRuns = GREEN, statuses = [] } = fixture;
    const n = pull.number;
    const sha = pull.head.sha;
    routes.push(
      [`pulls/${n}/files`, files.map((filename) => ({ filename }))],
      [`pulls/${n}/commits`, []],
      [`issues/${n}/comments`, []],
      [`pulls/${n}`, pull],
      [`commits/${sha}/check-runs`, { check_runs: checkRuns }],
      [`commits/${sha}/status?per_page=100&page=1`, { statuses: statuses.slice(0, 100) }],
      [`commits/${sha}/status?per_page=100&page=2`, { statuses: statuses.slice(100) }],
      [`compare/main...${sha}`, String(behindBy)],
      [`commits/${sha}`, OLD_COMMIT],
    );
  }
  boundedRun.mockImplementation(async (_cmd: string, args: string[]) => {
    const path = args.find((a) => a.startsWith('repos/')) ?? '';
    if (args.includes('POST')) return ok({ id: 1 });
    const hit = routes.find(([key]) => path.includes(key));
    return hit === undefined ? fail : ok(hit[1]);
  });
}

/** PR numbers the sweep posted a comment on. */
function postedOn(): string[] {
  return boundedRun.mock.calls
    .filter(([, args]) => (args as string[]).includes('POST'))
    .map(([, args]) => (args as string[]).join(' ').match(/issues\/(\d+)/)?.[1] ?? '');
}

const passOpts = {
  policy: {
    parkLabels: ['blocked'],
    staleLabels: [],
    staleCheck: null,
    rereviewGate: { check: 'policy', text: '❌ **auto-merge**' },
    holdMatch: null,
    automationGraceMs: 600_000,
    notMergingAfterMs: 300_000,
    ciStallMs: 3_600_000,
  },
  now: () => NOW,
  sleep: async () => {},
};

const statusOf = async (fixtures: Fixture[]) => {
  routeRepo(fixtures);
  return (await sweepPass('o/r', passOpts, newSweepMemory()))?.prs[0]?.status;
};

beforeEach(() => {
  boundedRun.mockReset();
});

describe('sweepPass: conflict lanes', () => {
  it('refreshes only the leader of a lane whose PRs share a file', async () => {
    routeRepo([
      { pull: makePull(4), files: ['package.json'], behindBy: 2 },
      { pull: makePull(9), files: ['package.json'], behindBy: 2 },
    ]);
    await sweepPass('o/r', passOpts, newSweepMemory());
    expect(postedOn()).toEqual(['4']);
  });

  it('refreshes PRs in separate lanes in the same pass', async () => {
    routeRepo([
      { pull: makePull(4), files: ['package.json'], behindBy: 2 },
      { pull: makePull(9), files: ['.github/workflows/ci.yml'], behindBy: 1 },
    ]);
    await sweepPass('o/r', passOpts, newSweepMemory());
    expect(postedOn()).toEqual(['4', '9']);
  });
});

describe('sweepPass: statuses', () => {
  it('does not refresh a parked PR', async () => {
    routeRepo([{ pull: makePull(4, { labels: [{ name: 'blocked' }] }), behindBy: 3 }]);
    await sweepPass('o/r', passOpts, newSweepMemory());
    expect(postedOn()).toEqual([]);
  });

  it('hands an unarmed PR past the grace window to the agent', async () => {
    expect(await statusOf([{ pull: makePull(4, { auto_merge: null }) }])).toBe('needs-review');
  });

  it('reports a current PR with red CI as needing a fix', async () => {
    const checkRuns: CheckRun[] = [
      { id: 1, name: 'ci', status: 'completed', conclusion: 'failure' },
    ];
    expect(await statusOf([{ pull: makePull(4), checkRuns }])).toBe('needs-fix');
  });

  it('ignores a cancelled run that a newer success superseded', async () => {
    const checkRuns: CheckRun[] = [
      { id: 1, name: 'ci', status: 'completed', conclusion: 'cancelled' },
      ...GREEN.map((r) => ({ ...r, id: 2 })),
    ];
    expect(await statusOf([{ pull: makePull(4), checkRuns }])).toBe('awaiting-merge');
  });

  it('sends a PR whose re-review gate failed back for review, even when stale', async () => {
    const checkRuns: CheckRun[] = [
      {
        id: 1,
        name: 'policy',
        status: 'completed',
        conclusion: 'failure',
        output: { summary: '- ❌ **auto-merge**: the head changed since arming' },
      },
    ];
    expect(await statusOf([{ pull: makePull(4), checkRuns, behindBy: 2 }])).toBe('needs-review');
  });

  it('reports a green PR left unmerged long after CI settled as not merging', async () => {
    const checkRuns = GREEN.map((r) => ({ ...r, completed_at: '2026-11-29T11:00:00Z' }));
    expect(await statusOf([{ pull: makePull(4), checkRuns }])).toBe('not-merging');
  });

  it('retries a PR whose read failed', async () => {
    routeRepo([{ pull: makePull(4) }]);
    failReadsMatching('check-runs');
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs[0]?.status).toBe('retrying');
  });

  it('retries a PR whose head moved between the list and the detail read', async () => {
    routeRepo([{ pull: makePull(4) }]);
    const routed = boundedRun.getMockImplementation();
    const moved = makePull(4, { head: { sha: 'newer' } });
    boundedRun.mockImplementation(async (cmd: string, args: string[]) =>
      args.some((a) => a.endsWith('pulls/4')) ? ok(moved) : routed?.(cmd, args),
    );
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs[0]?.status).toBe('retrying');
  });

  /** Run `passes` sweep passes on one memory; return the last pass's first PR status. */
  async function statusAfter(passes: number, memory = newSweepMemory()) {
    let status: string | undefined;
    for (let i = 0; i < passes; i++) {
      status = (await sweepPass('o/r', passOpts, memory))?.prs[0]?.status;
    }
    return status;
  }

  it('keeps retrying a failing head up to the failure cap', async () => {
    routeRepo([{ pull: makePull(4) }]);
    failReadsMatching('check-runs');
    expect(await statusAfter(MAX_FAILURES)).toBe('retrying');
  });

  it('hands a head to the agent once it passes the failure cap', async () => {
    routeRepo([{ pull: makePull(4) }]);
    failReadsMatching('check-runs');
    expect(await statusAfter(MAX_FAILURES + 1)).toBe('needs-escalation');
  });

  it('keeps a capped head capped on later passes', async () => {
    routeRepo([{ pull: makePull(4) }]);
    failReadsMatching('check-runs');
    expect(await statusAfter(MAX_FAILURES + 2)).toBe('needs-escalation');
  });

  it('clears the failure count after a clean pass', async () => {
    const memory = newSweepMemory();
    routeRepo([{ pull: makePull(4) }]);
    failReadsMatching('check-runs');
    await statusAfter(MAX_FAILURES - 1, memory);
    routeRepo([{ pull: makePull(4) }]);
    await statusAfter(1, memory);
    failReadsMatching('check-runs');
    expect(await statusAfter(MAX_FAILURES - 1, memory)).toBe('retrying');
  });

  it('times pending CI from the newest running check', async () => {
    const checkRuns: CheckRun[] = [
      {
        id: 1,
        name: 'old',
        status: 'in_progress',
        conclusion: null,
        started_at: '2026-11-29T09:00:00Z',
      },
      {
        id: 2,
        name: 'new',
        status: 'in_progress',
        conclusion: null,
        started_at: '2026-11-29T11:58:00Z',
      },
    ];
    expect(await statusOf([{ pull: makePull(4), checkRuns }])).toBe('waiting-ci');
  });

  it('reports a failed re-review gate even when the compare read fails', async () => {
    const checkRuns: CheckRun[] = [
      {
        id: 1,
        name: 'policy',
        status: 'completed',
        conclusion: 'failure',
        output: { summary: '- ❌ **auto-merge**: changed' },
      },
    ];
    routeRepo([{ pull: makePull(4), checkRuns }]);
    failReadsMatching('compare/');
    expect((await sweepPass('o/r', passOpts, newSweepMemory()))?.prs[0]?.status).toBe(
      'needs-review',
    );
  });
});

/** Fail every `gh` call whose argv mentions `fragment`, routing the rest as before. */
function failReadsMatching(fragment: string): void {
  const routed = boundedRun.getMockImplementation();
  boundedRun.mockImplementation(async (cmd: string, args: string[]) =>
    args.some((a) => a.includes(fragment)) ? fail : routed?.(cmd, args),
  );
}

describe('sweepPass: holds posted as red checks', () => {
  const TITLE = 'Update required: merge hold, not a CI failure';
  const RECENT = '2026-11-29T11:58:00Z';
  const makeHeldRun = (since = RECENT): CheckRun => ({
    id: 2,
    name: 'gate',
    status: 'completed',
    conclusion: 'action_required',
    started_at: since,
    completed_at: since,
    output: { title: TITLE, summary: '' },
  });
  const makeHeldStatus = (since = RECENT): CommitStatus => ({
    state: 'failure',
    description: TITLE,
    updated_at: since,
  });
  const holdOpts = {
    ...passOpts,
    policy: {
      ...passOpts.policy,
      staleLabels: ['update required'],
      staleCheck: 'gate',
      holdMatch: 'merge hold, not a CI failure',
    },
  };
  const heldStatusOf = async (fixture: Partial<Fixture>, opts: SweepPassOptions = holdOpts) => {
    routeRepo([{ pull: makePull(4), ...fixture }]);
    return (await sweepPass('o/r', opts, newSweepMemory()))?.prs[0]?.status;
  };

  /** One hold in the form gates used to post it, and in the red one. */
  const FORMS = [
    {
      form: 'pending',
      makeHold: (since: string) => ({
        checkRuns: [
          ...GREEN,
          { ...makeHeldRun(since), status: 'in_progress', conclusion: null, completed_at: null },
        ],
        statuses: [{ ...makeHeldStatus(since), state: 'pending' }],
      }),
    },
    {
      form: 'red',
      makeHold: (since: string) => ({
        checkRuns: [...GREEN, makeHeldRun(since)],
        statuses: [makeHeldStatus(since)],
      }),
    },
  ];

  // The verdict can land before the stale label does: neither form may read as broken CI.
  it.each(FORMS)('waits on a PR with only a $form hold', async ({ makeHold }) => {
    expect(await heldStatusOf(makeHold(RECENT))).toBe('waiting-ci');
  });

  it.each(FORMS)('reports a stalled $form hold as not merging', async ({ makeHold }) => {
    expect(await heldStatusOf(makeHold('2026-11-29T10:30:00Z'))).toBe('not-merging');
  });

  it('does not fire the re-review gate on a held check', async () => {
    const output = { title: TITLE, summary: '- ❌ **auto-merge**: changed' };
    const checkRuns = [{ ...makeHeldRun(), name: 'policy', output }];
    expect(await heldStatusOf({ checkRuns })).toBe('waiting-ci');
  });

  it('needs a fix when a real failure sits beside a hold', async () => {
    const checkRuns: CheckRun[] = [
      { id: 1, name: 'ci', status: 'completed', conclusion: 'failure' },
      makeHeldRun(),
    ];
    expect(await heldStatusOf({ checkRuns })).toBe('needs-fix');
  });

  it('needs a fix when a failed status past the first page is not a hold', async () => {
    const statuses = [
      ...Array.from({ length: 100 }, () => makeHeldStatus()),
      { state: 'failure', description: 'Broken', updated_at: RECENT },
    ];
    expect(await heldStatusOf({ statuses })).toBe('needs-fix');
  });

  it('still refreshes a held PR that carries the stale label', async () => {
    const pull = makePull(4, { labels: [{ name: 'update required' }] });
    const fixture = { pull, behindBy: 2, checkRuns: [...GREEN, makeHeldRun()] };
    expect(await heldStatusOf(fixture)).toBe('refreshing');
  });

  it('still sends a failed re-review gate back for review', async () => {
    const gate: CheckRun = {
      id: 3,
      name: 'policy',
      status: 'completed',
      conclusion: 'failure',
      output: { title: '1 blocking policy finding', summary: '- ❌ **auto-merge**: changed' },
    };
    expect(await heldStatusOf({ checkRuns: [makeHeldRun(), gate] })).toBe('needs-review');
  });

  it('reads a red hold as a failure when no hold text is given', async () => {
    expect(await heldStatusOf({ checkRuns: [makeHeldRun()] }, passOpts)).toBe('needs-fix');
  });
});

describe('sweepPass: listing', () => {
  it('leaves out PRs that Dependabot did not open', async () => {
    routeRepo([{ pull: makePull(4) }, { pull: makePull(5, { user: { login: 'rmartz' } }) }]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs.map((p) => p.number)).toEqual([4]);
  });

  it('treats a recreating notice as a refresh in progress', async () => {
    const body = '> **Dependabot is recreating this PR**';
    expect(await statusOf([{ pull: makePull(4, { body }), behindBy: 2 }])).toBe('refreshing');
  });

  it('reports an escalated head without calling refresh again', async () => {
    routeRepo([{ pull: makePull(4), behindBy: 2 }]);
    const memory = newSweepMemory();
    memory.escalated.add('4@sha4');
    const result = await sweepPass('o/r', passOpts, memory);
    expect(result?.prs[0]?.status).toBe('needs-escalation');
  });
});

describe('sweepDependabot: loop', () => {
  const loopOpts = { ...passOpts, intervalMs: 60_000, timeoutMs: 600_000, wait: async () => {} };

  it('runs exactly one pass with once, even while a PR is in motion', async () => {
    routeRepo([{ pull: makePull(4) }]);
    const result = await sweepDependabot('o/r', { ...loopOpts, once: true });
    expect(result).toMatchObject({ passes: 1, settled: false });
  });

  it('stops after one pass when only agent work is left', async () => {
    routeRepo([{ pull: makePull(4, { auto_merge: null }) }]);
    const result = await sweepDependabot('o/r', loopOpts);
    expect(result?.passes).toBe(1);
  });

  it('leaves a cooling-down PR for a later run instead of waiting on it', async () => {
    routeRepo([{ pull: makePull(4), behindBy: 2 }]);
    const routed = boundedRun.getMockImplementation();
    const comments = [
      {
        id: 11,
        user: { login: 'rmartz' },
        body: '@dependabot rebase',
        created_at: '2026-11-29T11:50:00Z',
      },
      {
        id: 12,
        user: { login: 'dependabot[bot]' },
        body: "this pull request was recently created and I'm still getting up to speed on it.",
        created_at: '2026-11-29T11:50:03Z',
      },
    ];
    boundedRun.mockImplementation(async (cmd: string, args: string[]) => {
      if (args.some((a) => a.includes('issues/4/comments'))) return ok(comments);
      return args.some((a) => a.includes('/reactions')) ? ok([]) : routed?.(cmd, args);
    });
    const result = await sweepDependabot('o/r', loopOpts);
    expect(result).toMatchObject({ passes: 1, settled: true, prs: [{ status: 'cooling-down' }] });
  });

  it('keeps passing until an armed PR merges, then reports it as left', async () => {
    routeRepo([{ pull: makePull(4) }]);
    const wait = vi.fn(async () => routeRepo([]));
    const result = await sweepDependabot('o/r', { ...loopOpts, wait });
    expect(result).toMatchObject({ left: [4], settled: true, passes: 2 });
  });

  it('stops on its timeout while a PR is still in motion', async () => {
    routeRepo([{ pull: makePull(4) }]);
    const result = await sweepDependabot('o/r', { ...loopOpts, timeoutMs: 30_000 });
    expect(result).toMatchObject({ settled: false, timedOut: true });
  });
});
