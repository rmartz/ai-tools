import { realSleep, type Sleeper } from './gh-call.js';
import { newSweepMemory, sweepPass, type SweepPassOptions } from './dependabot-sweep-pass.js';
import type { SweepPrReport } from './dependabot-sweep-lanes.js';

/**
 * Drive a repo's open Dependabot PRs as far as automation can take them, then
 * stop. Each pass refreshes the stale leader of every conflict lane (see
 * `sweepPass`); between passes the loop waits for Dependabot's rebases, CI and
 * native auto-merge to land. It returns once no PR is in a state the sweep can
 * still move, so what is left needs the agent (a fix, an escalation, a review,
 * or a re-arm) or, when Dependabot put a refresh off, a later run.
 */

export interface SweepOptions extends SweepPassOptions {
  /** Delay between passes. */
  intervalMs: number;
  /** Give up after this long, reporting the PRs still in motion. */
  timeoutMs: number;
  /** Run a single pass instead of looping. */
  once?: boolean;
  /**
   * The delay between passes, injectable for tests. Separate from the inherited
   * `sleep`, which is `gh`'s retry backoff inside a single call.
   */
  wait?: Sleeper;
}

export interface SweepResult {
  /** Every open Dependabot PR at the last pass. */
  prs: SweepPrReport[];
  /** PRs seen open in an earlier pass that have since merged or closed. */
  left: number[];
  passes: number;
  /** No PR is left that the sweep could still move: the rest need the agent or a later run. */
  settled: boolean;
  /** The loop stopped on its timeout while some PR was still in motion. */
  timedOut: boolean;
}

/** Sweep `repo` to a settled state, or `null` when the PR list cannot be read. */
export async function sweepDependabot(
  repo: string,
  opts: SweepOptions,
): Promise<SweepResult | null> {
  const wait = opts.wait ?? realSleep;
  const clock = opts.now ?? (() => new Date());
  const deadline = clock().getTime() + opts.timeoutMs;
  const memory = newSweepMemory();
  const seen = new Set<number>();
  let passes = 0;

  for (;;) {
    const pass = await sweepPass(repo, opts, memory);
    if (pass === null) return null;
    passes++;
    for (const p of pass.prs) seen.add(p.number);
    const open = new Set(pass.prs.map((p) => p.number));
    const left = [...seen].filter((n) => !open.has(n)).sort((a, b) => a - b);
    const done = !pass.active || opts.once === true;
    const timedOut = !done && clock().getTime() + opts.intervalMs > deadline;
    if (done || timedOut) {
      return { prs: pass.prs, left, passes, settled: !pass.active, timedOut };
    }
    await wait(opts.intervalMs);
  }
}
