#!/usr/bin/env node
// Thin CLI wrapper over `sweepDependabot`: parse args, print where every open
// Dependabot PR stands. Exit 0 when settled (what is left needs the agent or a later run), 3 when
// PRs are still in motion (timeout, or `--once`), 1 on a failed read, 2 on usage.
import { sweepDependabot } from '../dependabot-sweep.js';
import type { SweepPolicy } from '../dependabot-sweep-classify.js';
import { resolveRepoTarget } from '../gh-call.js';

const USAGE = `usage: ai-dependabot-sweep [--repo <owner/repo>] [--once] [--json]
  [--park-label <name>]... [--stale-label <name>]... [--stale-check <check-run>]
  [--rereview-check <check-run> --rereview-match <text>] [--hold-match <text>]
  [--automation-grace <s>] [--not-merging-after <s>] [--ci-stall <s>]
  [--interval <s>] [--timeout <s>]`;

interface Args {
  repo?: string;
  once: boolean;
  json: boolean;
  parkLabels: string[];
  staleLabels: string[];
  staleCheck: string | null;
  rereviewCheck: string | null;
  rereviewMatch: string | null;
  holdMatch: string | null;
  automationGraceS: number;
  notMergingAfterS: number;
  ciStallS: number;
  intervalS: number;
  timeoutS: number;
}

function usage(): never {
  console.error(USAGE);
  process.exit(2);
}

/** A non-negative number of seconds; `positive` also rejects zero. */
function seconds(value: string, positive = false): number {
  const n = Number(value);
  const ok = value.trim() !== '' && Number.isFinite(n) && (positive ? n > 0 : n >= 0);
  return ok ? n : usage();
}

function parse(argv: string[]): Args {
  const args: Args = {
    once: false,
    json: false,
    parkLabels: [],
    staleLabels: [],
    staleCheck: null,
    rereviewCheck: null,
    rereviewMatch: null,
    holdMatch: null,
    automationGraceS: 600,
    notMergingAfterS: 300,
    ciStallS: 3600,
    intervalS: 60,
    timeoutS: 1800,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // A missing value, or the next flag in its place (`--repo --once`), is a usage error.
    const value = () => {
      const v = argv[++i];
      return v === undefined || v.startsWith('--') ? usage() : v;
    };
    if (a === '--repo') args.repo = value();
    else if (a === '--once') args.once = true;
    else if (a === '--json') args.json = true;
    else if (a === '--park-label') args.parkLabels.push(value());
    else if (a === '--stale-label') args.staleLabels.push(value());
    else if (a === '--stale-check') args.staleCheck = value();
    else if (a === '--rereview-check') args.rereviewCheck = value();
    else if (a === '--rereview-match') args.rereviewMatch = value();
    else if (a === '--hold-match') args.holdMatch = value();
    else if (a === '--automation-grace') args.automationGraceS = seconds(value());
    else if (a === '--not-merging-after') args.notMergingAfterS = seconds(value());
    else if (a === '--ci-stall') args.ciStallS = seconds(value());
    else if (a === '--interval') args.intervalS = seconds(value(), true);
    else if (a === '--timeout') args.timeoutS = seconds(value());
    else usage();
  }
  // The gate needs both halves: a check name alone matches nothing useful.
  if ((args.rereviewCheck === null) !== (args.rereviewMatch === null)) usage();
  // Blank text would match every title, so it is a mistake (an unset variable), not "off".
  if (args.holdMatch?.trim() === '') usage();
  return args;
}

async function main(): Promise<void> {
  const args = parse(process.argv.slice(2));
  const repo = await resolveRepoTarget({ repo: args.repo });
  if (!repo)
    throw new Error('could not resolve repository (pass --repo, set GH_REPO, or run in a repo)');

  // `Required`: a policy field with no flag wired to it is a compile error.
  const policy: Required<SweepPolicy> = {
    parkLabels: args.parkLabels,
    staleLabels: args.staleLabels,
    staleCheck: args.staleCheck,
    rereviewGate:
      args.rereviewCheck !== null && args.rereviewMatch !== null
        ? { check: args.rereviewCheck, text: args.rereviewMatch }
        : null,
    holdMatch: args.holdMatch,
    automationGraceMs: args.automationGraceS * 1000,
    notMergingAfterMs: args.notMergingAfterS * 1000,
    ciStallMs: args.ciStallS * 1000,
  };
  const result = await sweepDependabot(repo, {
    policy,
    intervalMs: args.intervalS * 1000,
    timeoutMs: args.timeoutS * 1000,
    once: args.once,
  });
  if (result === null) throw new Error(`could not list open PRs in ${repo}`);

  if (args.json) console.log(JSON.stringify(result));
  else {
    for (const p of result.prs) console.log(`#${p.number} ${p.status} — ${p.reason}`);
    if (result.left.length > 0) console.log(`merged or closed: #${result.left.join(', #')}`);
    console.log(
      `${result.settled ? 'settled' : 'still in motion'} after ${result.passes} pass(es)`,
    );
  }
  if (!result.settled) process.exit(3);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
