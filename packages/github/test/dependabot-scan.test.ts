import { describe, it, expect, vi, beforeEach } from 'vitest';

// `gh` is a real-world boundary — mock the runtime so the test is hermetic.
const boundedRun = vi.fn();
vi.mock('@rmartz/agent-runtime', () => ({ boundedRun }));

const { scanDependabot } = await import('../src/dependabot-scan.js');
const { planTargets } = await import('../src/dependabot-scan-plan.js');

const RUN_PATH = 'dynamic/dependabot/dependabot-updates';
const CONFIG = [
  'updates:',
  '  - package-ecosystem: npm',
  '    directory: /',
  '  - package-ecosystem: github-actions',
  '    directory: /',
].join('\n');

const ok = (value: unknown) => ({
  stdout: typeof value === 'string' ? value : JSON.stringify(value),
  stderr: '',
  code: 0,
  timedOut: false,
});
const fail = { stdout: '', stderr: 'boom', code: 1, timedOut: false };
const created = (jobId: number) => ok(`HTTP/2.0 201 Created\r\n\r\n{"job_id":${jobId}}`);

interface Fake {
  runs?: { name: string; status?: string }[];
  jobs?: Record<number, { status: string; package_ecosystem?: string; errors?: unknown[] }>;
  start?: Record<string, number>;
  activeRuns?: number[];
}

/** Route `gh api` calls by endpoint; records each scan started. */
function fakeGh(fake: Fake): string[] {
  const posted: string[] = [];
  const active = [...(fake.activeRuns ?? [0])];
  boundedRun.mockImplementation(async (_cmd: string, argv: string[]) => {
    const path = argv.find((a) => a.startsWith('repos/')) ?? '';
    if (path.includes('/contents/.github/dependabot.yml')) return ok(CONFIG);
    if (argv.includes('POST')) {
      const eco = argv.find((a) => a.startsWith('package_ecosystem='))?.split('=')[1] ?? '';
      posted.push(eco);
      const id = fake.start?.[eco];
      return id === undefined ? fail : created(id);
    }
    const job = path.match(/dependabot\/updates\/(\d+)$/);
    if (job) {
      const j = fake.jobs?.[Number(job[1])];
      if (!j) return fail;
      return ok({
        job_id: Number(job[1]),
        directories: ['/.'],
        pull_requests: [],
        errors: [],
        ...j,
      });
    }
    if (path.includes('created=')) {
      const runs = (fake.runs ?? []).map((r) => ({ path: RUN_PATH, status: 'completed', ...r }));
      return ok({ workflow_runs: runs });
    }
    const n = active.length > 1 ? (active.shift() ?? 0) : (active[0] ?? 0);
    return ok({
      workflow_runs: Array.from({ length: n }, () => ({ path: RUN_PATH, status: 'queued' })),
    });
  });
  return posted;
}

const clock = () => {
  let t = Date.parse('2026-12-21T12:00:00Z');
  return {
    now: () => t,
    call: { sleep: async (ms: number) => void (t += ms) },
  };
};

beforeEach(() => {
  boundedRun.mockReset();
});

describe('planTargets', () => {
  it('makes one target for all entries of a multi-ecosystem group', () => {
    const e = (ecosystem: string) => ({
      ecosystem,
      directories: ['/'],
      targetBranch: null,
      multiEcosystemGroup: 'infra',
    });
    expect(planTargets([e('docker'), e('github-actions')]).map((p) => p.label)).toEqual([
      'group infra',
    ]);
  });
});

describe('scanDependabot', () => {
  it('skips an entry with a recent full scan and scans the rest', async () => {
    const posted = fakeGh({
      runs: [{ name: 'npm_and_yarn in /. - Update #11' }],
      jobs: { 11: { status: 'completed', package_ecosystem: 'npm' }, 22: { status: 'completed' } },
      start: { 'github-actions': 22 },
    });
    const report = await scanDependabot('o/r', clock());
    expect(posted).toEqual(['github-actions']);
    expect(report.entries.map((e) => `${e.target} ${e.outcome}`)).toEqual([
      'npm / recent',
      'github-actions / scanned',
    ]);
  });

  it('does not count a failed scan as recent', async () => {
    const posted = fakeGh({
      runs: [{ name: 'npm_and_yarn in /. - Update #11' }],
      jobs: { 11: { status: 'failed', package_ecosystem: 'npm' }, 33: { status: 'completed' } },
      start: { npm: 33 },
    });
    await scanDependabot('o/r', { ...clock(), ecosystem: 'npm' });
    expect(posted).toEqual(['npm']);
  });

  it('reports a recent scan that completed with errors as a problem', async () => {
    fakeGh({
      runs: [{ name: 'npm_and_yarn in /. - Update #11' }],
      jobs: { 11: { status: 'completed_with_errors', package_ecosystem: 'npm', errors: ['x'] } },
    });
    const report = await scanDependabot('o/r', { ...clock(), ecosystem: 'npm' });
    expect(report.problems).toEqual([{ target: 'npm /', error: 'x' }]);
  });

  it('reports a refused scan and carries on', async () => {
    fakeGh({ start: { npm: 33 }, jobs: { 33: { status: 'completed' } } });
    const report = await scanDependabot('o/r', clock());
    expect(report.problems.map((p) => p.target)).toEqual(['github-actions /']);
  });

  it('reports a job that never finishes as a timeout', async () => {
    fakeGh({ start: { npm: 33 }, jobs: { 33: { status: 'in_progress' } } });
    const report = await scanDependabot('o/r', { ...clock(), ecosystem: 'npm', timeoutMs: 60_000 });
    expect(report.entries[0]?.outcome).toBe('timeout');
  });

  it('waits for the follow-up jobs to settle before returning', async () => {
    fakeGh({ start: { npm: 33 }, jobs: { 33: { status: 'completed' } }, activeRuns: [0, 2, 0, 0] });
    const c = clock();
    const start = c.now();
    const report = await scanDependabot('o/r', { ...c, ecosystem: 'npm', intervalMs: 1000 });
    expect({ followUps: report.followUps, waited: c.now() - start }).toEqual({
      followUps: 'done',
      waited: 3000,
    });
  });

  it('starts scans without waiting when asked', async () => {
    fakeGh({ start: { npm: 33 } });
    const report = await scanDependabot('o/r', { ...clock(), ecosystem: 'npm', wait: false });
    expect(report).toEqual({
      entries: [
        { target: 'npm /', outcome: 'started', jobIds: [33], pullRequests: [], errors: [] },
      ],
      followUps: 'skipped',
      problems: [],
    });
  });
});
