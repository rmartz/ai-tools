---
type: Library
title: dependabot
description: The @rmartz/github Dependabot tooling — scanning dependabot.yml entries for new versions and waiting for the jobs, waiting on a @dependabot request with missed-request detection, and the conflict-lane sweep (statuses, staleness, the re-review gate, holds posted as red checks, stateless stuck timers) that loops until nothing is left that it can move.
resource: packages/github/src/dependabot-sweep.ts
tags: [foundation, github, dependabot, auto-merge, conflict-lanes]
---

# @rmartz/github — Dependabot tooling

The parts of `@rmartz/github` that work Dependabot PRs: scanning for new versions,
waiting on a single `@dependabot` request, and sweeping every open Dependabot PR to
a settled state.
The general PR refresh primitive both build on, `refreshPr`, is on
[github](github.md).

## Version-update scans

In `dependabot-config.ts`, `dependabot-scan-api.ts`, `dependabot-scan-plan.ts` and
`dependabot-scan.ts`. Starts Dependabot version-update scans through the REST API and waits for them, so
a caller doesn't hand-write `gh api` polling loops. The API's behavior (what a scan
does to open PRs, cooldowns, the follow-up jobs) is described in rmartz/ai's
`docs/guidance/dependabot-scan.md`.

- `readDependabotConfig(repo)` / `parseDependabotConfig(text)` — the `updates`
  entries of `.github/dependabot.yml` (or `.yaml`): ecosystem as spelled in the file,
  directories, `target-branch`, `multi-ecosystem-group`. Directories are normalized
  so the file's `/` and the job API's `/.` compare equal.
- `planTargets(entries, { ecosystem?, directory? })` — pure. One scan target per
  entry; every entry of a multi-ecosystem group shares one target, since it can only
  be scanned with its group. `jobMatches(target, job)` says whether a job scanned it.
- `startScan(repo, target)` — `POST dependabot/updates` (or
  `…/multi-ecosystem-groups/<group>`), returning the job ids. On `429` it waits the
  `Retry-After` seconds once, unless the header is missing or over 600 s.
- `readScanJob(repo, jobId)`, `listScanRuns(repo, since)`, `countActiveScanRuns(repo)`
  — the job record and the `dynamic/dependabot/dependabot-updates` Actions runs. A run
  title without ` for <dependencies>` is a full scan, and its `Update #<id>` names the
  job.
- `scanDependabot(repo, opts)` — the whole step. It skips any target with a full
  scan in the last `recentMs` (default 6 h; `0` scans everything). A job counts as
  recent while it runs, or once it ends `completed` or `completed_with_errors` (the
  errors are reported). `failed` and `cancelled` don't count. It then starts a scan
  per remaining target and polls the jobs. Last, it waits for the follow-up jobs that
  rebuild open PRs, which the first job doesn't list, until no updater run is
  unfinished for two polls in a row. Each wait is limited by `timeoutMs` (default
  20 min). Nothing throws: an unreadable config, a refused scan, job errors and a wait
  that runs out all land in `problems`.

CLI: `ai-dependabot-scan [--repo <owner/repo>] [--ecosystem <e>] [--directory <d>]
[--force | --recent-hours <h>] [--no-wait] [--timeout <s>] [--interval <s>] [--json]`.
It prints one line per target (`recent`, `scanned`, `errors`, `refused`, `timeout`,
or `started` with `--no-wait`), then the follow-up result, and each problem on
stderr. `--json` prints the report instead. Exit 0 with no problems, 1 with any, 2
for bad usage or an unresolvable repository.

## Request waiting (`dependabot-state.ts`, `dependabot-response.ts`, `wait-for-dependabot.ts`)

TS port of dotfiles' `wait-for-dependabot.py` + `lib/dependabot_state.py`, plus
**missed-request detection**.

- `readDependabotSnapshot(repo, pr)` — one REST read of a PR's Dependabot
  lifecycle: state (`open`/`closed`/`merged`), body rebase marker, the latest
  `@dependabot rebase|recreate` request (and whether `dependabot[bot]` reacted to
  it), and the latest `dependabot[bot]` commit and comment times. `null` on a
  failed read.
- `classifyDependabotResponse(snapshot, { now, ackGraceMs? })` — pure. `answered`
  when the PR closed, Dependabot pushed or commented after the request, the body
  shows `Dependabot rebase failed`, or a self-started rebase finished; `missed` when the request is older than the
  ack grace (default 180 s) and Dependabot never reacted; otherwise `pending`. While
  the body says `Dependabot is rebasing this PR` (or `is recreating`, which
  `bodyRebaseMarker` reads the same way) it is `pending` when there is no
  request, or when Dependabot already pushed or replied after the latest one (a new,
  self-started rebase that the earlier answer says nothing about). An unanswered
  request still falls through to `missed`. The marker has no timestamp, so one that
  never clears after an answered request reads `pending` until the wait times out:
  a slower outcome, but never a false `answered`.
  Dependabot acks a command it picks up with a 👍 within seconds, so no reaction
  means it dropped the request. An acknowledged request stays `pending`.
- `waitForDependabot(repo, prs, { all?, intervalMs?, timeoutMs?, ackGraceMs? })` —
  polls until the first PR resolves (or every PR with `all`). Outcome is
  `answered` / `missed` / `timeout` / `error` (5 consecutive failed reads); with
  `all`, any missed PR makes the outcome `missed`. Clock, sleeper and reader are
  injectable.

CLI: `ai-wait-for-dependabot [--repo <owner/repo>] [--all] [--interval <s>]
[--timeout <s>] [--ack-grace <s>] <pr>…` (exit 0 answered · 1 timeout · 2 read
failure/usage · 3 missed — Dependabot never acknowledged the request; re-request or
check the PR).

## The sweep

Drives a repo's open Dependabot PRs as far as automation can take them, so the
agent is left only with the PRs that need judgment, plus any whose refresh
Dependabot put off until a later run. The sweep **never arms,
approves, reviews or merges**. Arming belongs to the repo's automation (which arms
patch/minor bumps) or to the agent that approves a major. Everything else belongs
to the agent too.

### Conflict lanes (`conflict-lanes.ts`)

`buildConflictLanes(prs)` is pure. A **conflict lane** is a connected group of PRs
linked by shared changed files. PRs in different lanes merge in either order. PRs
in one lane can't both stay current, so the lane is worked one PR (its leader) at a
time.

In practice this usually means one lane per manifest directory. Every npm or pnpm
bump in a directory touches its `package.json` and lockfile, so they share a lane
and are refreshed one after another.

### One pass (`dependabot-sweep-pass.ts`, `dependabot-sweep-lanes.ts`)

`sweepPass(repo, opts, memory)` lists the open Dependabot PRs in one paginated call.
A PR counts as armed when GitHub's native `auto_merge` is set, never by label.

- **Parked** PRs, those with a park label, get no further reads.
- **Unarmed** PRs need only their head commit's time.
- **Armed** PRs also get `mergeable`, changed files and CI.

Per-head reads (files, commit time) are cached by SHA for the run. An armed PR's
files are read before the PR itself, and the PR read must show the listed head of an
open PR: if Dependabot pushed in between, or the PR merged or closed, it is
`retrying` this pass instead of mixing state from two heads. A PR that merged or
closed drops into `left` on the next pass.

Each armed PR is checked against the re-review gate first, then for staleness. The
rest go into lanes. In each lane, members are ranked: rebasing, then current, then
stale, then red, then stuck. The first member holds the lead:

- A current or rebasing leader makes every stale member wait.
- A stale leader goes through `refreshPr`.
- A refreshed leader keeps the lead only while its outcome is active. When the
  refresh escalates, is cooling down or closes the PR, or finds it current but red
  or stuck, the lead
  passes to the next member in the same pass. A rebasing notice that never clears
  gives up the lead the same way, so one stuck PR never holds a whole lane.

Within one run, an escalated head is reported without another `refreshPr`. After 3
passes in a row in which a head's read or refresh failed, it goes to
`needs-escalation` from the next pass on. Any pass without a failure for that head
resets the count, including a pass where it wasn't attempted (held behind another
PR's failed read, or waiting in its lane); the loop's timeout bounds that case. Both shortcuts are keyed by PR and SHA, so they
clear when the head moves.

Statuses (the **active** ones keep the loop running):

| Status                 | Meaning                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `parked`               | Has a park label.                                                                    |
| `automation-pending`\* | Unarmed; head still inside the automation grace window.                              |
| `needs-review`         | Unarmed past the grace window, or armed with the re-review gate failing.             |
| `refreshing`\*         | A rebase was requested or is running.                                                |
| `retrying`\*           | A read or a `refreshPr` call failed; the next pass retries it.                       |
| `cooling-down`         | Dependabot put the refresh off until a cooldown passes; a later run retries it.      |
| `needs-escalation`     | `refreshPr` escalated, a rebasing notice never cleared, or 3 failures.               |
| `needs-fix`            | Current, with red CI.                                                                |
| `waiting-ci`\*         | Current, with CI running or held.                                                    |
| `awaiting-merge`\*     | Current and green; native auto-merge should land it.                                 |
| `not-merging`          | Current, but stuck: green long after CI settled, or CI pending or held past a stall. |
| `awaiting-lane`        | Stale, waiting on its lane's leader.                                                 |
| `closed`               | `refreshPr` found it closed, or closed it as untracked by Dependabot.                |

\* active

While any armed PR's read fails, the pass refreshes nothing: a missing leader
could otherwise let another member be rebased while it is mid-merge.

### Staleness

A PR is stale when it has a merge conflict, any `staleLabels` label, or
`behind_by > 0` from the compare API. When the `staleCheck` check-run is present on
the head, the labels alone decide, so a merge-safety repo doesn't rebase PRs whose
verdict says they can wait. A stale label that lingers on a branch that is in fact
current (`refreshPr` returns `already-current`) is judged as current. Every label
and check name comes from the caller. The package hard-codes none.

### The re-review gate

`rereviewGate: { check, text }` sends an armed PR back to the agent as
`needs-review`, ahead of any refresh. It fires when the named check-run failed and
its output summary contains `text`, a literal string, not a regex. It is meant for a
guard that fails when the armed change is no longer the reviewed one, such as
pr-policy's `auto-merge` finding:
`--rereview-check pr-policy --rereview-match '❌ **auto-merge**'`.

That text depends on pr-policy's summary format: its `src/report.ts` writes one
`- <icon> **<check>**: <message>` line per finding. So the text stays
caller-supplied and changes whenever that format changes. The sweep never re-arms.
GitHub keeps auto-merge on across a rebase, and re-arming after a material change
needs a review.

### Holds

Some gates post a red check for a PR that is only held: waiting on a label, a
person's sign-off or a branch update. They do it because a pending check reads as
"CI still running". `holdMatch` (`--hold-match <text>`) names the text that marks
such a check, for example `--hold-match 'merge hold, not a CI failure'`. A failed
check-run whose output **title** contains it, or a failed commit status whose
**description** does, is a hold. Case is ignored.

A hold counts exactly as a pending check does: the PR is `waiting-ci`, then
`not-merging` once the CI stall timer runs out, and never `needs-fix`. A real failure
beside a hold is still `needs-fix`. So a stale PR whose red verdict lands before its
stale label waits a pass instead of going to the agent as broken.

The text decides, not the conclusion: other apps use `action_required` too, so one
without the text is a failure. Without the option every red check is a failure, and
blank text is a usage error. A
gate that still posts its holds as pending needs no option and behaves the same. A
held check never fires the re-review gate, which needs a real failure.

### Stateless timers (`dependabot-sweep-ci.ts`, `dependabot-sweep-classify.ts`)

The CI read (`readCi`) folds a head's check-runs and commit statuses into one
state and the two clocks below. It shares GitHub's pending rule for check-runs
(`isCheckRunPending`) with the merge-safety reader. It judges every commit status
on its own, across pages, because the combined `state` can't tell a hold from a
failure.

Every timer is judged from GitHub's own timestamps, never from memory of earlier
passes. A fresh process (`--once`) therefore reaches the same statuses as a
long-running loop. It only repeats the refresh calls the in-run shortcuts above save.

- **Automation grace** (default 600 s): an unarmed PR whose head commit is younger
  than this is `automation-pending`. The head commit's age stands in for "has
  automation run on this head", which can't be read: `pull_request_target`
  workflow runs record the base SHA, and the arming automation posts no check-run.
  Unarmed PRs aren't read for CI, so `needs-review` may also mean red CI or a
  conflict made automation decline.
- **Not merging** (default 300 s): a current, green PR still open this long after
  its last check-run completed or commit status settled is stuck. With neither, the
  timer starts at the head commit.
- **CI stall** (default 3600 s) has two uses:
  - A current PR whose CI is still pending this long after the newest running check
    started (or a commit status last went pending) is stuck. This covers a required
    check held for a human sign-off, posted pending or as a red [hold](#holds). With
    no started run, the timer starts at the head commit, which covers a run that
    never started.
  - A rebasing notice that hasn't cleared this long after the PR's last update is
    stuck too, because Dependabot edits the body when the rebase starts. Any other
    activity (a comment, a label) also bumps `updated_at`, so on a busy PR this
    timer restarts and the loop's timeout is the backstop.

Check-runs are reduced to the newest run of each name first, so a superseded or
re-run check doesn't read as a failure. A `stale` conclusion (GitHub expired the
run) counts as pending, not passing. Only the first 100 check-runs on a head are
read.

### The loop (`dependabot-sweep.ts`)

`sweepDependabot(repo, opts)` repeats `sweepPass` every `intervalMs` until no PR has
an active status, or until `timeoutMs` runs out. `once` runs a single pass. The
result holds:

- the last pass's PRs;
- the PRs that merged or closed during the run (`left`);
- `passes`, `settled` and `timedOut`.

### CLI

```text
ai-dependabot-sweep [--repo <owner/repo>] [--once] [--json]
  [--park-label <l>]... [--stale-label <l>]... [--stale-check <check-run>]
  [--rereview-check <check-run> --rereview-match <text>] [--hold-match <text>]
  [--automation-grace <s>] [--not-merging-after <s>] [--ci-stall <s>]
  [--interval <s>] [--timeout <s>]
```

Defaults: grace 600 s, not-merging 300 s, CI stall 3600 s, interval 60 s (must be
above 0), timeout 1800 s.

Exit codes: 0 settled (everything left needs the agent or a later run),
1 read failure, 2 usage,
3 still in motion (timed out, or `--once` with work in flight).
