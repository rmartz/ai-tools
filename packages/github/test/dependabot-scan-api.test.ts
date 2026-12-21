import { describe, it, expect, vi, beforeEach } from 'vitest';

// `gh` is a real-world boundary — mock the runtime so the test is hermetic.
const boundedRun = vi.fn();
vi.mock('@rmartz/agent-runtime', () => ({ boundedRun }));

const { countActiveScanRuns, parseHttpResponse, parseScanJob, parseScanRunTitle, startScan } =
  await import('../src/dependabot-scan-api.js');

const sleep = vi.fn(async () => {});
const ok = (stdout: string) => ({ stdout, stderr: '', code: 0, timedOut: false });
const http = (status: string, headers: string[], body: string, code = 0) => ({
  stdout: [`HTTP/2.0 ${status}`, ...headers, '', body].join('\r\n'),
  stderr: code === 0 ? '' : `gh: ${status}`,
  code,
  timedOut: false,
});
const npmRoot = { kind: 'entry', ecosystem: 'npm', directory: '/', targetBranch: null } as const;

beforeEach(() => {
  boundedRun.mockReset();
  sleep.mockClear();
});

describe('parseScanRunTitle', () => {
  it('reads a full scan and its job id', () => {
    expect(parseScanRunTitle('npm_and_yarn in /. - Update #1808453220')).toEqual({
      jobId: 1808453220,
      full: true,
    });
  });

  it('reads a run with `for <dependency>` as a refresh, not a full scan', () => {
    expect(parseScanRunTitle('npm_and_yarn in / for turbo - Update #17').full).toBe(false);
  });
});

describe('parseScanJob', () => {
  it('normalizes directories and describes errors', () => {
    const job = parseScanJob({
      job_id: 5,
      status: 'completed_with_errors',
      package_ecosystem: 'npm',
      directories: ['/.'],
      multi_ecosystem_group: null,
      pull_requests: [480],
      errors: [{ 'error-type': 'dependency_file_not_found', 'error-detail': 'no lockfile' }],
      html_url: 'https://example/5',
    });
    expect(job).toMatchObject({
      directories: ['/'],
      errors: ['"dependency_file_not_found": "no lockfile"'],
    });
  });

  it('rejects a record without a job id', () => {
    expect(parseScanJob({ status: 'completed' })).toBeNull();
  });
});

describe('parseHttpResponse', () => {
  it('splits status, lower-cased headers and body', () => {
    const r = parseHttpResponse('HTTP/2.0 429 Too Many\r\nRetry-After: 30\r\n\r\n{"a":1}');
    expect(r).toEqual({ status: 429, headers: { 'retry-after': '30' }, body: '{"a":1}' });
  });
});

describe('startScan', () => {
  it('returns the queued job id', async () => {
    boundedRun.mockResolvedValue(http('201 Created', [], '{"job_id":9,"status":"queued"}'));
    expect(await startScan('o/r', npmRoot, { sleep })).toEqual({ jobIds: [9] });
  });

  it('posts a group scan to the multi-ecosystem endpoint and returns every job', async () => {
    boundedRun.mockResolvedValue(http('201 Created', [], '{"jobs":[{"job_id":1},{"job_id":2}]}'));
    const result = await startScan('o/r', { kind: 'group', group: 'infra' }, { sleep });
    expect(result).toEqual({ jobIds: [1, 2] });
  });

  it('waits Retry-After once on 429, then tries again', async () => {
    boundedRun
      .mockResolvedValueOnce(http('429 Too Many Requests', ['Retry-After: 30'], '{}', 1))
      .mockResolvedValueOnce(http('201 Created', [], '{"job_id":9}'));
    expect(await startScan('o/r', npmRoot, { sleep })).toEqual({ jobIds: [9] });
    expect(sleep).toHaveBeenCalledWith(30_000);
  });

  it('gives up on a Retry-After over the limit', async () => {
    boundedRun.mockResolvedValue(http('429 Too Many Requests', ['Retry-After: 900'], '{}', 1));
    const result = await startScan('o/r', npmRoot, { sleep });
    expect(result).toEqual({ error: 'HTTP 429: gh: 429 Too Many Requests' });
  });
});

describe('countActiveScanRuns', () => {
  it('counts only unfinished updater runs', async () => {
    const runs = [
      { path: 'dynamic/dependabot/dependabot-updates', status: 'in_progress' },
      { path: 'dynamic/dependabot/dependabot-updates', status: 'completed' },
      { path: 'dynamic/copilot', status: 'in_progress' },
    ];
    boundedRun.mockResolvedValue(ok(JSON.stringify({ workflow_runs: runs })));
    expect(await countActiveScanRuns('o/r', { sleep })).toBe(1);
  });
});
