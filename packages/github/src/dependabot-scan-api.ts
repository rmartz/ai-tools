import { boundedRun } from '@rmartz/agent-runtime';
import { ghCall, realSleep, type GhCallOptions } from './gh-call.js';
import { normalizeDirectory } from './dependabot-config.js';

/**
 * REST reads and writes for Dependabot version-update scans: start one, read a
 * job, list the `dynamic/dependabot/dependabot-updates` runs. The rules these
 * follow are in rmartz/ai's `docs/guidance/dependabot-scan.md`.
 */

export const SCAN_RUN_PATH = 'dynamic/dependabot/dependabot-updates';

export const TERMINAL_JOB_STATUSES = [
  'completed',
  'completed_with_errors',
  'failed',
  'cancelled',
] as const;

export interface ScanJob {
  jobId: number;
  status: string;
  /** `package-ecosystem` as spelled in `dependabot.yml`. */
  ecosystem: string;
  directories: string[];
  multiEcosystemGroup: string | null;
  pullRequests: number[];
  errors: string[];
  htmlUrl: string;
}

/** One run of the Dependabot updater, from the Actions runs list. */
export interface ScanRun {
  /** The job's id, from the run title's `Update #<id>`, or `null`. */
  jobId: number | null;
  /** A full scan of an entry; `false` for a run that refreshes named dependencies. */
  full: boolean;
  createdAt: string;
}

/** Where a scan is started: one entry, or one multi-ecosystem group. */
export type ScanTarget =
  | { kind: 'entry'; ecosystem: string; directory: string; targetBranch: string | null }
  | { kind: 'group'; group: string };

export type StartResult = { jobIds: number[] } | { error: string };

/** Retry-After waits longer than this give up instead (seconds). */
export const MAX_RETRY_AFTER_S = 600;

const POST_TIMEOUT_MS = 30_000;

export function isTerminalJobStatus(status: string): boolean {
  return (TERMINAL_JOB_STATUSES as readonly string[]).includes(status);
}

function describeError(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e !== null && typeof e === 'object') {
    const o = e as Record<string, unknown>;
    const parts = [o['error-type'] ?? o['type'], o['error-detail'] ?? o['detail'] ?? o['message']];
    const text = parts.filter((p) => p !== undefined && p !== null).map((p) => JSON.stringify(p));
    if (text.length > 0) return text.join(': ');
  }
  return JSON.stringify(e);
}

/** Parse a job record from `GET dependabot/updates/<id>`. */
export function parseScanJob(raw: unknown): ScanJob | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o['job_id'] !== 'number' || typeof o['status'] !== 'string') return null;
  const dirs = Array.isArray(o['directories']) ? o['directories'] : [];
  return {
    jobId: o['job_id'],
    status: o['status'],
    ecosystem: typeof o['package_ecosystem'] === 'string' ? o['package_ecosystem'] : '',
    directories: dirs.filter((d): d is string => typeof d === 'string').map(normalizeDirectory),
    multiEcosystemGroup:
      typeof o['multi_ecosystem_group'] === 'string' ? o['multi_ecosystem_group'] : null,
    pullRequests: Array.isArray(o['pull_requests'])
      ? o['pull_requests'].filter((n): n is number => typeof n === 'number')
      : [],
    errors: Array.isArray(o['errors']) ? o['errors'].map(describeError) : [],
    htmlUrl: typeof o['html_url'] === 'string' ? o['html_url'] : '',
  };
}

export async function readScanJob(
  repo: string,
  jobId: number,
  call: GhCallOptions = {},
): Promise<ScanJob | null> {
  const out = await ghCall(
    { argv: ['gh', 'api', `repos/${repo}/dependabot/updates/${jobId}`] },
    null,
    call,
  );
  if (out === null) return null;
  try {
    return parseScanJob(JSON.parse(out));
  } catch {
    return null;
  }
}

/**
 * Classify a run title. A full scan is `<ecosystem> in <dir> - Update #<id>`;
 * a refresh of open PRs adds ` for <dependencies>` after the directory.
 */
export function parseScanRunTitle(title: string): { jobId: number | null; full: boolean } {
  const id = title.match(/ - Update #(\d+)$/);
  return { jobId: id ? Number(id[1]) : null, full: !/ in \S+ for /.test(title) };
}

interface RawRun {
  path?: string;
  name?: string | null;
  status?: string;
  created_at?: string;
}

async function readRuns(
  repo: string,
  query: string,
  call: GhCallOptions,
): Promise<RawRun[] | null> {
  const out = await ghCall(
    { argv: ['gh', 'api', `repos/${repo}/actions/runs?event=dynamic&${query}`] },
    null,
    call,
  );
  if (out === null) return null;
  try {
    const runs = (JSON.parse(out) as { workflow_runs?: RawRun[] }).workflow_runs ?? [];
    return runs.filter((r) => r.path === SCAN_RUN_PATH);
  } catch {
    return null;
  }
}

/** The updater's runs created since `sinceIso`, newest first; `null` on a failed read. */
export async function listScanRuns(
  repo: string,
  sinceIso: string,
  call: GhCallOptions = {},
): Promise<ScanRun[] | null> {
  const runs = await readRuns(repo, `per_page=100&created=>=${sinceIso}`, call);
  return (
    runs?.map((r) => ({ ...parseScanRunTitle(r.name ?? ''), createdAt: r.created_at ?? '' })) ??
    null
  );
}

/** How many updater runs have not completed (follow-up jobs included); `null` on a failed read. */
export async function countActiveScanRuns(
  repo: string,
  call: GhCallOptions = {},
): Promise<number | null> {
  const runs = await readRuns(repo, 'per_page=50', call);
  return runs === null ? null : runs.filter((r) => r.status !== 'completed').length;
}

/** Split `gh api -i` output into the status code, headers and body. */
export function parseHttpResponse(text: string): {
  status: number;
  headers: Record<string, string>;
  body: string;
} {
  const split = text.search(/\r?\n\r?\n/);
  const head = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? '' : text.slice(split).replace(/^\r?\n\r?\n/, '');
  const [statusLine = '', ...lines] = head.split(/\r?\n/);
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { status: Number(statusLine.split(' ')[1] ?? 0), headers, body };
}

function startArgv(repo: string, target: ScanTarget): string[] {
  if (target.kind === 'group') {
    const path = `repos/${repo}/dependabot/updates/multi-ecosystem-groups/${target.group}`;
    return ['gh', 'api', '-i', '-X', 'POST', path];
  }
  const argv = ['gh', 'api', '-i', '-X', 'POST', `repos/${repo}/dependabot/updates`];
  argv.push('-f', `package_ecosystem=${target.ecosystem}`, '-f', `directory=${target.directory}`);
  if (target.targetBranch) argv.push('-f', `target_branch=${target.targetBranch}`);
  return argv;
}

function jobIdsFrom(body: string): number[] {
  const parsed = JSON.parse(body) as { job_id?: number; jobs?: { job_id?: number }[] };
  const ids = parsed.jobs ? parsed.jobs.map((j) => j.job_id) : [parsed.job_id];
  return ids.filter((n): n is number => typeof n === 'number');
}

/**
 * Start a scan. On `429` it waits the `Retry-After` seconds and tries once more,
 * unless the header is missing or asks for more than {@link MAX_RETRY_AFTER_S}.
 * GitHub returns the entry's unfinished (or under a minute old) job instead of
 * starting another, so the ids may name a job already running.
 */
export async function startScan(
  repo: string,
  target: ScanTarget,
  call: GhCallOptions = {},
): Promise<StartResult> {
  const sleep = call.sleep ?? realSleep;
  const [command = 'gh', ...args] = startArgv(repo, target);
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await boundedRun(command, args, { timeoutMs: POST_TIMEOUT_MS, cwd: call.cwd });
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
    const http = parseHttpResponse(res.stdout);
    if (res.code === 0 && http.status >= 200 && http.status < 300) {
      try {
        const jobIds = jobIdsFrom(http.body);
        if (jobIds.length > 0) return { jobIds };
      } catch {
        // fall through to the error below
      }
      return { error: `unexpected response: ${http.body.slice(0, 200)}` };
    }
    const retryAfter = Number(http.headers['retry-after']);
    if (http.status === 429 && attempt === 0 && retryAfter > 0 && retryAfter <= MAX_RETRY_AFTER_S) {
      await sleep(retryAfter * 1000);
      continue;
    }
    const message = res.stderr.trim() || http.body.slice(0, 200) || 'request failed';
    return { error: http.status ? `HTTP ${http.status}: ${message}` : message };
  }
  return { error: 'HTTP 429: still rate limited after Retry-After' };
}
