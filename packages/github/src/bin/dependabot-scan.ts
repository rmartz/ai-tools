#!/usr/bin/env node
// Thin CLI over `scanDependabot`: scan a repo's dependabot.yml entries for new
// versions, wait for the jobs and their follow-up jobs, and report.
//
// usage: ai-dependabot-scan [--repo <owner/repo>] [--ecosystem <e>] [--directory <d>]
//                           [--force | --recent-hours <h>] [--no-wait]
//                           [--timeout <s>] [--interval <s>] [--json]
//
// Exit codes: 0 no problems · 1 a problem (unreadable config, refused or failed
//             scan, job errors, a wait ran out) · 2 bad usage or no repository
import { resolveRepoTarget } from '../gh-call.js';
import { DEFAULT_RECENT_MS, scanDependabot, type EntryReport } from '../dependabot-scan.js';

const USAGE =
  'usage: ai-dependabot-scan [--repo <owner/repo>] [--ecosystem <e>] [--directory <d>] ' +
  '[--force | --recent-hours <h>] [--no-wait] [--timeout <s>] [--interval <s>] [--json]';

interface Args {
  repo?: string;
  ecosystem?: string;
  directory?: string;
  recentMs: number;
  wait: boolean;
  timeoutSeconds: number;
  intervalSeconds: number;
  json: boolean;
}

function usageError(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
}

function number(flag: string, value: string | undefined): number {
  const n = Number(value);
  if (value === undefined || !Number.isFinite(n) || n < 0) usageError(`${flag} needs a number`);
  return n;
}

function text(flag: string, value: string | undefined): string {
  if (value === undefined || value.startsWith('--')) usageError(`${flag} needs a value`);
  return value;
}

function parse(argv: string[]): Args {
  const args: Args = {
    recentMs: DEFAULT_RECENT_MS,
    wait: true,
    timeoutSeconds: 1200,
    intervalSeconds: 15,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') args.repo = text(a, argv[++i]);
    else if (a === '--ecosystem') args.ecosystem = text(a, argv[++i]);
    else if (a === '--directory') args.directory = text(a, argv[++i]);
    else if (a === '--force') args.recentMs = 0;
    else if (a === '--recent-hours') args.recentMs = number(a, argv[++i]) * 3600_000;
    else if (a === '--no-wait') args.wait = false;
    else if (a === '--timeout') args.timeoutSeconds = number(a, argv[++i]);
    else if (a === '--interval') args.intervalSeconds = number(a, argv[++i]);
    else if (a === '--json') args.json = true;
    else usageError(`unexpected argument: ${a}`);
  }
  return args;
}

function describe(e: EntryReport): string {
  const jobs = e.jobIds.length > 0 ? ` job ${e.jobIds.join(', ')}` : '';
  const prs =
    e.pullRequests.length > 0 ? `, PRs ${e.pullRequests.map((n) => `#${n}`).join(' ')}` : '';
  const errors = e.errors.length > 0 ? ` — ${e.errors.join('; ')}` : '';
  return `${e.target}: ${e.outcome}${jobs}${prs}${errors}`;
}

async function main(): Promise<void> {
  const args = parse(process.argv.slice(2));
  const repo = await resolveRepoTarget({ repo: args.repo });
  if (!repo) usageError('could not resolve repository (pass --repo or set GH_REPO)');

  const report = await scanDependabot(repo, {
    ecosystem: args.ecosystem,
    directory: args.directory,
    recentMs: args.recentMs,
    wait: args.wait,
    timeoutMs: args.timeoutSeconds * 1000,
    intervalMs: args.intervalSeconds * 1000,
  });

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const e of report.entries) console.log(describe(e));
    if (report.entries.length === 0) console.log('no matching dependabot.yml entries');
    console.log(`follow-up jobs: ${report.followUps}`);
    for (const p of report.problems) console.error(`problem: ${p.target}: ${p.error}`);
  }
  process.exit(report.problems.length > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
