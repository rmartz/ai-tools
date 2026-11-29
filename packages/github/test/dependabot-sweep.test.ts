import { describe, it, expect, vi, beforeEach } from 'vitest';

// `gh` is a real-world boundary — mock the runtime so the test is hermetic.
const boundedRun = vi.fn();
vi.mock('@rmartz/agent-runtime', () => ({ boundedRun }));

const { sweepPass, newSweepMemory } = await import('../src/dependabot-sweep-pass.js');
const { sweepDependabot } = await import('../src/dependabot-sweep.js');

const NOW = new Date('2026-11-29T12:00:00Z');
const OLD_COMMIT = '2026-11-29T10:00:00Z';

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
  mergeable: true,
  ...over,
});

interface Fixture {
  pull: ReturnType<typeof makePull>;
  files: string[];
  behindBy: number;
  checkRuns?: {
    name: string;
    status: string;
    conclusion: string | null;
    output?: { summary: string };
  }[];
}

/**
 * Route each `gh api` call by its `repos/...` path. Keys are tried most specific
 * first, so `pulls/7/files` never falls through to `pulls/7`.
 */
function routeRepo(fixtures: Fixture[]): void {
  const routes: [string, unknown][] = [['pulls?state=open', fixtures.map((f) => f.pull)]];
  for (const { pull, files, behindBy, checkRuns } of fixtures) {
    const n = pull.number;
    const sha = pull.head.sha;
    routes.push(
      [`pulls/${n}/files`, files.map((filename) => ({ filename }))],
      [`pulls/${n}/commits`, []],
      [`issues/${n}/comments`, []],
      [`pulls/${n}`, pull],
      [`commits/${sha}/check-runs`, { check_runs: checkRuns ?? [] }],
      [`commits/${sha}/status`, { state: 'pending', statuses: [] }],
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

/** `[pr, body]` for every comment the sweep posted. */
function posted(): [string, string][] {
  return boundedRun.mock.calls
    .filter(([, args]) => (args as string[]).includes('POST'))
    .map(([, args, opts]) => {
      const path = (args as string[]).find((a) => a.startsWith('repos/')) ?? '';
      const body = (JSON.parse((opts as { input: string }).input) as { body: string }).body;
      return [path.match(/issues\/(\d+)/)?.[1] ?? '', body];
    });
}

const passOpts = {
  policy: {
    parkLabels: ['blocked'],
    staleLabels: [],
    staleCheck: null,
    automationGraceMs: 600_000,
    rereviewGate: { check: 'policy', pattern: /\*\*auto-merge\*\*/ },
  },
  notMergingAfterMs: 300_000,
  now: () => NOW,
  sleep: async () => {},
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
    expect(posted()).toEqual([['4', '@dependabot rebase']]);
  });

  it('reports the follower as waiting on its leader', async () => {
    routeRepo([
      { pull: makePull(4), files: ['package.json'], behindBy: 2 },
      { pull: makePull(9), files: ['package.json'], behindBy: 2 },
    ]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs.find((p) => p.number === 9)).toMatchObject({
      status: 'awaiting-lane',
      leader: 4,
    });
  });

  it('refreshes PRs in separate lanes in the same pass', async () => {
    routeRepo([
      { pull: makePull(4), files: ['package.json'], behindBy: 2 },
      { pull: makePull(9), files: ['.github/workflows/ci.yml'], behindBy: 1 },
    ]);
    await sweepPass('o/r', passOpts, newSweepMemory());
    expect(posted().map(([pr]) => pr)).toEqual(['4', '9']);
  });

  it('leads a lane with the PR that can merge as it stands', async () => {
    routeRepo([
      { pull: makePull(4), files: ['package.json'], behindBy: 2 },
      { pull: makePull(9), files: ['package.json'], behindBy: 0 },
    ]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs.find((p) => p.number === 4)?.leader).toBe(9);
  });
});

describe('sweepPass: PRs the sweep leaves alone', () => {
  it('does not refresh a parked PR', async () => {
    routeRepo([
      { pull: makePull(4, { labels: [{ name: 'blocked' }] }), files: ['a'], behindBy: 3 },
    ]);
    await sweepPass('o/r', passOpts, newSweepMemory());
    expect(posted()).toEqual([]);
  });

  it('hands an unarmed PR past the grace window to the agent', async () => {
    routeRepo([{ pull: makePull(4, { auto_merge: null }), files: ['a'], behindBy: 3 }]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs[0]?.status).toBe('needs-review');
  });

  it('notes when a new head disarmed a PR seen armed earlier in the run', async () => {
    const memory = newSweepMemory();
    routeRepo([{ pull: makePull(4), files: ['a'], behindBy: 0 }]);
    await sweepPass('o/r', passOpts, memory);
    routeRepo([
      {
        pull: makePull(4, { auto_merge: null, head: { sha: 'newsha' } }),
        files: ['a'],
        behindBy: 0,
      },
    ]);
    const result = await sweepPass('o/r', passOpts, memory);
    expect(result?.prs[0]?.reason).toContain('disarmed');
  });

  it('reports a current PR with red CI as needing a fix', async () => {
    const checkRuns = [{ name: 'ci', status: 'completed', conclusion: 'failure' }];
    routeRepo([{ pull: makePull(4), files: ['a'], behindBy: 0, checkRuns }]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs[0]?.status).toBe('needs-fix');
  });

  it('sends an armed PR whose re-review gate failed back for review', async () => {
    const checkRuns = [
      {
        name: 'policy',
        status: 'completed',
        conclusion: 'failure',
        output: { summary: '- ❌ **auto-merge**: the head changed since arming' },
      },
    ];
    routeRepo([{ pull: makePull(4), files: ['a'], behindBy: 0, checkRuns }]);
    const result = await sweepPass('o/r', passOpts, newSweepMemory());
    expect(result?.prs[0]?.status).toBe('needs-review');
  });
});

describe('sweepDependabot: loop', () => {
  const loopOpts = { ...passOpts, intervalMs: 60_000, timeoutMs: 600_000, wait: async () => {} };

  it('stops after one pass when only agent work is left', async () => {
    routeRepo([{ pull: makePull(4, { auto_merge: null }), files: ['a'], behindBy: 0 }]);
    const result = await sweepDependabot('o/r', loopOpts);
    expect(result?.passes).toBe(1);
  });

  it('keeps passing until an armed PR merges, then reports it as left', async () => {
    routeRepo([{ pull: makePull(4), files: ['a'], behindBy: 0 }]);
    const wait = vi.fn(async () => routeRepo([]));
    const result = await sweepDependabot('o/r', { ...loopOpts, wait });
    expect(result).toMatchObject({ left: [4], settled: true, passes: 2 });
  });

  it('stops on its timeout while a PR is still in motion', async () => {
    routeRepo([{ pull: makePull(4), files: ['a'], behindBy: 0 }]);
    const result = await sweepDependabot('o/r', { ...loopOpts, timeoutMs: 30_000 });
    expect(result).toMatchObject({ settled: false, timedOut: true });
  });
});
