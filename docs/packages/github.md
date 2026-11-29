---
type: Library
title: github
description: Layer-0 GitHub client — REST-first issue/label ops, rate-limit backoff, PR summary, and Discussions.
resource: packages/github/src/index.ts
tags: [foundation, github, issues, labels, rate-limit]
---

# @rmartz/github

The shared GitHub client every higher layer composes. Layer-0: it imports only
`@rmartz/agent-runtime` (for `boundedRun`) and nothing else internal. It knows
nothing about any consumer's gate/verdict labels.

## Design: REST-first with GraphQL fallback

GitHub's REST and GraphQL APIs draw from **separate** hourly rate-limit pools.
Every issue/label op prefers the REST endpoint (`gh api`) and, only on a
rate-limit error, falls back to the equivalent GraphQL `gh` subcommand — so
exhausting one pool degrades to the other rather than failing. Transient (non
rate-limit) failures are retried with bounded exponential backoff. All ops
**soft-fail to `null`** rather than throwing, matching the tracking/self-report
callers' posture. The shared transport core is `ghCall(primary, fallback, opts)`
in `gh-call.ts`.

## Surface

### Issue ops (`issue-ops.ts`)

- `findOpenIssue(repo, { label?, titleEquals?, titlePrefix?, titleContains? })` —
  first matching open issue URL, or `null`. Matching is **client-side** (exact),
  so it is reliable regardless of GitHub's fuzzy server-side title search. PRs
  excluded.
- `createIssue(repo, { title, body, labels? })` — new issue URL, or `null`.
- `addIssueComment(repo, issue, body)` — comment URL, or `null`. Named to avoid
  colliding with the Discussions `addComment`.
- `addAssignees(repo, issue, assignees)` — `null` on empty list or failure.

`issue` accepts a number or an issue/PR URL (`issueNumber()` normalizes it).

### Labels (`labels.ts`)

- `listLabels(repo)` — `Label[]` (`{ name, color, description }`) or `null`.
  Accepts both the REST primary's NDJSON and the fallback's single array.
- `createLabel` / `updateLabel` (with `{ newName }` to rename in place) /
  `addLabels` / `removeLabel`. Colors are sent without a leading `#` (REST
  requirement); label names are URL-encoded into REST paths.

### Rate-limit coordinator (`rate-limit.ts`)

- `readRateLimitState(path?)` / `writeRateLimitState(state, path?)` —
  cross-process state shared by tools using one auth token. The Python original
  used `fcntl.flock`, which Node lacks; writers here serialize via an atomic
  temp-write + `rename` (atomic on POSIX), so readers never see a torn file and
  concurrent writers settle last-writer-wins. Path is overridable via the
  `GH_RATE_LIMIT_STATE` env var (default `<tmpdir>/gh-rate-limit-state.json`).
- `rateLimitGuard(apiType?, { path?, sleep?, log? })` — best-effort courtesy
  backoff before an API call: `< 100` remaining → warn + 10–30 s; `< 300` →
  1–5 s; otherwise no-op. Returns immediately when state is absent or stale, so
  callers must never depend on it for correctness.

### Read craft (`pr-summary.ts`, `pr-reads.ts`, `pr-diff.ts`, `repo-status.ts`)

- `fetchPrSummary(repo, prNumber)` — coordination-relevant PR metadata.
- `listPrReviews(repo, prNumber)` — a PR's reviews, body text dropped (only
  `{id, state, submittedAt, commitId, user}`), sorted most-recent first. REST-only
  (review history has no clean `gh` subcommand fallback); soft-fails to `[]`.
- `listIssueComments(repo, prNumber)` — the PR's conversation comments
  (`{id, author, body, createdAt}`) across all pages (`gh api --paginate`);
  soft-fails to `[]`.
- `computePrDiff(baseSha, headSha, repo?, { warn? })` — the review diff between
  two commits, returned as formatted patch text. When the range contains a merge
  commit it walks the branch's **first-parent chain** so a `main` pull doesn't
  flood the diff: clean merges collapse to a one-line note, but any file the
  merge changed relative to **both** parents (a conflict resolution / evil merge)
  is surfaced with its patch. Falls back to a single unified diff when there is no
  merge commit, the chain can't be reconstructed, or the compare is truncated
  (>250 commits). `repo` follows `resolveRepoTarget` precedence (explicit →
  `GH_REPO` → cwd), so it works from a caller that cannot pin its cwd.
- `gatherRepoStatus({ cwd?, repo? })` — open issues (blocked/manual filtered, deps
  parsed from the body), milestones, and open PRs with resolved closing-issue
  numbers (same-repo closing refs → `feat/issue-<N>-*` branch → `Closes #N` body).
  Keys are camelCase TS-native (not the Python snake_case). Targets the repo via
  `resolveRepoTarget` (explicit `repo` → `GH_REPO` → cwd) and scopes every `gh`
  query to it, so it works from a caller that cannot pin its cwd.

### Write craft (`pr-comment.ts`, `threads.ts`)

- `postPrComment(repo, pr, body, { model?, skillMeta? })` — post a plain comment
  with the `_<model>_` signing footer and (optionally) a pre-rendered hidden
  skill-meta marker. Transport is `addIssueComment` (REST-first + fallback);
  soft-fails to `null`. The marker is produced by `renderSkillMeta` in
  `@rmartz/agent-runtime`; the `ai-pr-comment` CLI exposes it as
  `--skill-meta <marker>`. **Resolving** the marker's fields (PR-head, the
  dispatcher's skill-file hash, the coordinator transcript / start time) is the
  dispatcher's job — coordinator- and harness-specific — so this
  layer renders and posts but does not auto-resolve.
- `resolveThread(threadId)` — resolve a review thread by its `PRRT_` node ID
  (GraphQL; thread resolution has no REST equivalent).
- `dismissThread(threadId, replyBody)` — **reply-before-resolve**: post a visible
  reply, then resolve. Returns `'ok'` / `'reply_only'` (reply landed, resolve
  failed — retry `resolveThread` without re-posting) / `'failed'`. Single-shot
  (no retry) so a non-idempotent reply POST is never duplicated.

### Hidden-JSON markers (`json-marker.ts`)

- `renderJsonMarker(kind, value)` — render a machine-readable record as a hidden
  `<!-- <kind>: <base64-json> -->` comment. Base64 (not raw JSON) so a record may
  carry free-form markdown, braces, or `-->` without a delimiter collision.
- `parseLatestJsonMarker(kind, commentBodies, { match? })` — return the LAST marker
  of `kind` that parses and satisfies `match` (bodies are chronological, so latest
  wins), else `null`. Malformed markers are skipped, never thrown. This is the
  carrier the review-cycle craft skills use to emit records for a runner; the typed
  record shapes live in `@rmartz/pr-review` (`review-records.ts`).

### PR-write primitives (`pr-ops.ts`)

- `createPullRequest(repo, { base, head, title, body?, draft? })` — open a PR,
  returning its URL or `null`. Raw create only: the PR **lifecycle** beyond it
  (`[WIP]`/draft promotion, labels, milestone) is the caller's/coordinator's.
- `submitReview(repo, pr, event, { body? })` — submit a review (`APPROVE` /
  `COMMENT` / `REQUEST_CHANGES`). Consumed by `@rmartz/pr-review` (#23).
- `mergePullRequest(repo, pr, method?)` — the raw merge call, returning the merge
  `sha` (or `true` when absent). The **gated, serialized** merge path (mutex,
  idempotency, re-validation) is the caller's; this is only the primitive it
  composes.
- `closePullRequest(repo, pr)` — close a PR unmerged, returning `true` or `null`;
  any explanatory comment is the caller's to post.

All four are thin, label-free, gate-free client wrappers.

### PR refresh (`pr-refresh.ts`, `dependabot-refresh.ts`, `pr-refresh-reads.ts`)

One entry point for "bring this PR current against its base": the caller states
the goal and the strategy is chosen by the PR's author. It is **stateless** — every
call re-derives its decision from the PR, so concurrent agents converge.

- `refreshPr(repo, pr, { force?, policy?, now? })` → `{ outcome, reason }`, where
  `outcome` is one of `PR_REFRESH_OUTCOMES`: `already-current`, `requested-rebase`,
  `requested-recreate`, `updated`, `pending`, `escalate`, `closed`,
  `closed-untracked`, `failed`. A branch that is not behind its base (compare
  `behind_by == 0`) and not conflicting is `already-current` with nothing posted;
  `force` skips that check (for when Dependabot wrongly claims a branch is
  current).
- **Dependabot PRs** are only ever updated by comment command, never by
  `update-branch` or a push. `decideDependabotRefresh(timeline, now, policy?)` is
  the pure state machine over the PR's timeline since Dependabot's last
  force-push:

  | Observed on the latest request                                                 | Decision                     |
  | ------------------------------------------------------------------------------ | ---------------------------- |
  | No request since the last Dependabot push                                      | post `rebase`                |
  | Body says "Dependabot is rebasing this PR", or request inside its window       | wait (`pending`)             |
  | Refusal reply ("edited by someone other than…", "already up-to-date with…")    | `rebase` → post `recreate`   |
  | Body says "Dependabot rebase failed"                                           | `rebase` → post `recreate`   |
  | `recreate` refused or failed, or an unrecognised Dependabot reply              | `escalate`                   |
  | No response after the window                                                   | re-post the **same** command |
  | That command already posted `maxAttempts` times this cycle                     | `escalate`                   |
  | Any reply since the push: "I don't have any knowledge about this pull request" | close (`closed-untracked`)   |

  The no-knowledge reply means Dependabot has lost track of the PR: no command
  can recover it, so `refreshPr` closes it (`closePullRequest`) and then posts an
  explanatory comment. Closing first keeps retries from stacking comments: a
  closed PR stops at the `closed` gate. Dependabot is expected (not yet observed)
  to open a fresh PR for the update on a later run. Like every decision here,
  this runs only on a PR that needs refreshing; an untracked PR that is still
  current is left alone until it falls behind.

  Dependabot 👍-reacts to every command it picks up — refused ones too — so the
  reaction only marks a request **acknowledged**, which switches it to the longer
  wait window. Defaults (`DEFAULT_DEPENDABOT_REFRESH_POLICY`): 10 minutes
  unacknowledged, 30 minutes acknowledged, 3 attempts per command.
  `readDependabotTimeline(repo, pr, body)` maps the shared
  `readDependabotActivity(repo, pr)` read (the same one `readDependabotSnapshot`
  uses) — request comments, Dependabot's replies, its last commit and the newest
  request's reactions — onto the timeline.

- **Every other PR** goes through GitHub's `update-branch` API, pinned to the head
  SHA that was read (`expected_head_sha`). A conflicting PR is `escalate` instead:
  `update-branch` cannot resolve conflicts.

This is the single-PR primitive. Deciding _which_ PRs to refresh, and when, is
orchestration (e.g. the `/dependabot` skill).

### Origin-repo provenance stamp (`origin-stamp.ts`)

Stamps the agent's **origin repo** (the repository its session is anchored to)
onto a PR or issue it just created, so a cross-repo create — an agent working in
repo A opening an artifact in repo B — is visible on the artifact itself. Runs as
a Claude Code `PostToolUse` hook _behind_ the create itself, not as a
create-wrapper, because agents create directly rather than through a wrapper — a
wrapper would be bypassed exactly when it matters. It handles both create paths
agents use: `gh pr create` / `gh issue create` run in Bash (how agents open PRs,
since that is the command the desktop app binds to the session) and the MCP
creates (`mcp__github__create_pull_request`, `mcp__github__issue_write`).

- `parseHookPayload(raw)` — a `PostToolUse` payload → `StampContext`
  (`{ kind, targetRepo, number }`), or `null` when it is not a handled create (wrong
  tool, an `issue_write` update, a Bash command that is not `gh pr|issue create`, a
  failed create, or a missing target repo). For a Bash create, the target repo and
  number come from the artifact URL `gh` prints to stdout (the last matching one),
  so `--repo` and cwd resolution need no parsing.
- `extractCreatedNumber(toolResponse)` — the created number across the shapes the
  response can take: a structured object, an MCP `{ content: [{ text }] }` envelope, or
  a raw string carrying a `/pull|issues/N` URL.
- `resolveOriginRepo({ projectDir?, env? })` — the origin `owner/repo` from
  `CLAUDE_PROJECT_DIR` (populated in hook execution, pinned to the session origin) →
  `git -C <dir> remote get-url origin` → normalized slug; `null` when unknown.
- `renderStamp` / `applyStamp` — the visible origin footer (every create) plus a
  cross-repo warning banner (when origin ≠ target). `applyStamp` returns `null` when
  the body already carries the hidden `<!-- agent-origin: … -->` marker, so a
  re-fired hook never double-stamps.
- `stampOriginRepo(rawPayload)` — the end-to-end orchestrator the CLI calls:
  parse → resolve → fetch body → apply → edit. **Soft-fails** to a `skipped`/`error`
  outcome and never throws, so the hook always exits 0 and never blocks creation.

### Dependabot request waiting (`dependabot-state.ts`, `dependabot-response.ts`, `wait-for-dependabot.ts`)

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
  the body says `Dependabot is rebasing this PR` it is `pending` when there is no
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

### Merge-safety waiting (`merge-safety-state.ts`, `merge-safety-verdict.ts`, `wait-for-merge-safety.ts`)

Waits on the `merge-safety` check (rmartz/merge-safety, whose
`docs/check-run-contract.md` defines the verdicts) so a caller doesn't encode the
timing in prose.

- `readMergeSafetySnapshot(repo, pr)` — the PR's state, head SHA and the
  `merge-safety` verdict **on that head**: the commit status first (what the merge
  gate relies on), else the newest titled `merge-safety` check-run. Title-less runs
  are the consumer's Actions job entries, not verdicts, and are skipped. A verdict
  on an older head never counts, and the `update required` label (which lags) is
  never read. `null` on a failed read.
- `classifyMergeSafety(snapshot)` — pure. `passed` (success), `failed` (failure:
  `Merge conflict`, `Base CI failing`, `Could not evaluate`), `blocked` (pending with
  the title `Update required`: the branch is behind its base and merge-safety will
  not re-run until it is updated), `merged`, `closed` (without merging), or
  `waiting` (no verdict yet, or `Re-evaluating`).
- `waitForMergeSafety(repo, pr, { intervalMs?, timeoutMs?, noVerdictGraceMs?,
previousHead? })` — polls until the verdict is final. Outcome is one of the above,
  `no-verdict` (the current head went the grace, default 600 s, without a final
  verdict: nothing posted, as after a cancelled first evaluation, or a
  `Re-evaluating` that never resolved; the grace restarts when the head moves),
  `timeout` (default 1800 s; the head kept moving) or `error` (5 consecutive failed
  reads). `blocked` ends the wait at once. Pass `previousHead` (full or abbreviated
  SHA) right after updating the branch: GitHub applies the update asynchronously,
  and until the head moves off it, its old `Update required` (or any non-final or
  `failed` verdict) reads as "update not landed yet" instead of `blocked`. A
  `passed` verdict there still counts: the update had nothing to do. Clock, sleeper and reader are injectable.

### Dependabot sweep (`conflict-lanes.ts`, `dependabot-sweep*.ts`)

Drives a repo's open Dependabot PRs as far as automation can take them, so the
agent is left only with the PRs that need judgment. The sweep **never arms,
approves, reviews or merges**. Arming belongs to the repo's automation (in this
fleet, bot-automerge arms patch/minor bumps) or to the agent that approves a
major. Everything else belongs to the agent too.

- `buildConflictLanes(prs)` / `pickLeader(lane, rank)` are pure. A **conflict
  lane** is a connected group of PRs linked by shared changed files. PRs in
  different lanes merge in either order. PRs in one lane can't both stay current,
  so only the lane's leader is refreshed.
- `sweepPass(repo, opts, memory)` handles one pass. It reads every open Dependabot
  PR. A PR counts as armed when GitHub's native `auto_merge` is set, never by label.
  Armed, unparked PRs are grouped into lanes. Each stale lane leader goes through
  `refreshPr`, and every PR gets a status:
  - `parked`: has a park label.
  - `automation-pending`: unarmed, and its head is still inside the automation
    grace window.
  - `needs-review`: unarmed past the grace window. The reason notes when a new
    head disarmed a PR seen armed earlier in the run.
  - `refreshing`: a rebase was requested or is running.
  - `needs-escalation`: `refreshPr` escalated or failed.
  - `needs-fix`: current, with red CI.
  - `waiting-ci`: current, with CI still running.
  - `awaiting-merge`: current and green.
  - `not-merging`: green but unmerged past `notMergingAfterMs`.
  - `awaiting-lane`: a stale follower waiting on its leader.
  - `closed`, `unreadable`.

  Leaders are ranked in this order: rebasing, current, stale, red, stuck.

- Staleness: a merge conflict, any `staleLabels` label, or `behind_by > 0` from the
  compare API. When the `staleCheck` check-run is present on the head, the labels
  alone decide, so a merge-safety repo doesn't rebase PRs whose verdict says they
  can wait. Every label and check name comes from the caller. The package
  hard-codes none.
- A **re-review gate** (`rereviewGate: { check, pattern }`) sends an armed,
  current PR back to the agent as `needs-review` instead of `needs-fix`. It fires
  when the named check-run failed and its output summary matches the pattern. It
  is for a guard that fails when the armed change is no longer the reviewed one,
  such as pr-policy's `auto-merge` finding (`--rereview-check pr-policy
--rereview-pattern '❌ \*\*auto-merge\*\*'`). The sweep never re-arms: GitHub keeps
  auto-merge on across a rebase, and re-arming after a material change needs a
  review.
- The grace window exists because `pull_request_target` workflow runs record the
  base SHA, so "has automation run on this head" can't be read. The head commit's
  age stands in for it.
- `sweepDependabot(repo, opts)` loops `sweepPass` every `intervalMs` until no PR
  has an active status (`automation-pending`, `refreshing`, `waiting-ci`,
  `awaiting-merge`) or `timeoutMs` runs out. `once` runs a single pass. The result
  has the last pass's PRs, the PRs that merged or closed during the run (`left`),
  `passes`, `settled` and `timedOut`.

### Discussions (`discussions.ts`)

The GraphQL Discussions client (no REST / `gh` equivalent) behind the `discuss` / `discuss-curate` skills.

- Write/find: `findDiscussionByTitle`, `createDiscussion`, `addComment`,
  `markAnswer`, `listCategories`, `getRepositoryId`.
- `findOrCreateDiscussion(repo, categorySlug, title, body)` — find-by-exact-title
  or create in the slugged category; one-call find-or-create.
- Read for curation: `listComments(discussionId)` and
  `getDiscussion(repo, number)` return `DiscussionCommentDetail` (body,
  `authorLogin`, `createdAt`, `isAnswer`, `upvoteCount`) so a curator can evaluate
  prior approaches and pick an answer.
- Target repo (`discuss-helpers.ts`, none built in): `resolveDiscussionsRepo` takes the
  flag, else `$AI_DISCUSSIONS_REPO`; `requireDiscussionsRepo` and `parseDiscussionRef`
  (on a bare number; a URL carries its repo) throw `MISSING_DISCUSSIONS_REPO` without one.

### Shared

- `currentRepo({ cwd? })` — resolve the current `owner/repo` (the **cwd-derived**
  slug). Prefers `gh repo view`, then **falls back to parsing the git remote**
  (`git remote get-url origin` via `parseSlugFromRemoteUrl`) when that yields
  nothing — `gh repo view` is GraphQL, so a throttled GraphQL pool would otherwise
  strand slug resolution (it was blocking `ai-new-worktree`). It ignores `GH_REPO`,
  so it stays correct for callers that need the local checkout's repo (e.g.
  new-worktree assigning an issue).
- `parseSlugFromRemoteUrl(url)` — pure helper: `owner/repo` from an ssh / https /
  `git://` GitHub remote URL (with or without `.git`), or an already-bare
  `owner/repo` slug, or `null`.
- `resolveRepoTarget({ repo?, env?, cwd? })` — the one shared resolver every
  cwd-only PR/GitHub CLI routes through, with a uniform precedence: **explicit
  `repo` (a `--repo` flag) → `GH_REPO` → cwd `gh repo view`**. `GH_REPO` is
  consulted _before_ shelling to `gh repo view` (which ignores it), so it is a real
  override — the fix for sub-agents whose Bash cwd resets between calls and can't
  pin a cwd. Soft-fails to `null`; the cwd fallback runs through `ghCall`, so
  rate-limit classification still applies at the resolution step.

## CLIs

Thin `bin/` wrappers; all logic stays in the library:
`ai-pr-summary [owner/repo] <pr> [--repo <owner/repo>]`,
`ai-pr-diff <base> <head> [owner/repo] [--repo <owner/repo>]`,
`ai-repo-status [--repo <owner/repo>]`,
`ai-pr-comment --model <m> [--repo <owner/repo>] [--keep-body] <pr> <body-or-file>`,
`ai-create-pr --base <b> --head <h> --title <t> [--body <body-or-file>] [--draft] [--repo <owner/repo>]`,
`ai-create-issue --title <t> [--body <body-or-file>] [--label <l> …] [--repo <owner/repo>]`,
`ai-resolve-thread <id>…`, `ai-dismiss-thread <id> <reply>`,
`ai-post-json-marker [--repo <owner/repo>] <pr> <kind> <json-file-or-literal>` (post
a record as a hidden marker), `ai-read-json-marker [--repo <owner/repo>]
[--match-pr-head <sha>] <pr> <kind>` (print the latest such record, exit 1 if none),
`ai-pr-refresh [--repo <owner/repo>] [--force] [--json] <pr>` (bring a PR current;
prints the outcome and reason, exits 0 for a settled outcome, 1 for `failed`, 3 for
`escalate`),
`ai-wait-for-dependabot [--repo <owner/repo>] [--all] [--interval <s>] [--timeout <s>]
[--ack-grace <s>] <pr>…` (exit 0 answered · 1 timeout · 2 read failure/usage ·
3 missed — Dependabot never acknowledged the request; re-request or check the PR),
`ai-wait-for-merge-safety [--repo <owner/repo>] [--interval <s>] [--timeout <s>]
[--no-verdict-grace <s>] [--previous-head <sha>] [--json] <pr>` (exit 0 passed ·
1 timeout · 2 read failure/usage · 3 failed · 4 blocked — `Update required`, update
the branch · 5 no verdict on the head · 6 merged · 7 closed unmerged),
`ai-dependabot-sweep [--repo <owner/repo>] [--once] [--json] [--park-label <l>]…
[--stale-label <l>]… [--stale-check <check-run>] [--rereview-check <check-run>
--rereview-pattern <regex>] [--automation-grace <s>]
[--not-merging-after <s>] [--interval <s>] [--timeout <s>]` (sweep the repo's
Dependabot PRs until only agent work is left; defaults: grace 600 s, not-merging
300 s, interval 60 s, timeout 1800 s; exit 0 settled · 1 read failure · 2 usage ·
3 still in motion — timed out, or `--once` with work in flight).

`ai-origin-stamp` is the odd one out — not an interactive command but a
`PostToolUse` **hook** entrypoint. It reads the hook payload as JSON on stdin,
resolves the origin repo from `CLAUDE_PROJECT_DIR`, and edits the just-created
PR/issue to stamp its origin (and warn on a cross-repo create). It takes no args,
writes only a one-line status to stderr, and always exits 0. Wire it in the
harness `settings.json` as a `PostToolUse` hook matched on `Bash`,
`mcp__github__create_pull_request`, and `mcp__github__issue_write` (a matcher of
`Bash|mcp__github__create_pull_request|mcp__github__issue_write`). Every Bash
call reaches it, but anything other than `gh pr|issue create` is skipped at parse
time without touching the network.

Every repo-scoped CLI here resolves its target through `resolveRepoTarget`
(explicit `--repo`/positional `owner/repo` → `GH_REPO` → cwd `gh repo view`), so a
caller that cannot pin its cwd — a sub-agent, most of all — targets the repo with a
flag or `GH_REPO` and **never needs `cd <dir> && ai-*`**. (`ai-resolve-thread` /
`ai-dismiss-thread` are repo-agnostic — they act on `PRRT_` GraphQL node IDs.)

`ai-create-pr` / `ai-create-issue` read a file-or-literal body and print the new
URL. They are for **non-agent** callers (shell steps, CI jobs, scripted
pipelines); label/milestone/lifecycle policy stays with the coordinator. Skills
running in an agent turn do not use them: they open PRs with `gh pr create` run
directly in Bash (which the Claude desktop app binds to the session) and issues
with the GitHub MCP tools. A create inside a wrapper subprocess is invisible to
the app, so the PR would never be associated with the session.

Discussions (`--repo`, else `$AI_DISCUSSIONS_REPO`; category `q-a`) — the no-code path for the
`discuss` / `discuss-curate` skills:
`ai-discuss <title> <body-file> [--repo] [--category] [--model] [--project] [--commit]`
(find-or-create + signed comment), `ai-start-discussion <title> <question-body-file>
[--repo] [--category]` (open a thread seeded with a _question_ → prints the number to
fan out `/discuss <n>`), `ai-discussion-read <number|url> [--repo] [--json]`
(readable thread status; `--json` for raw), `ai-discussion-answer <comment-node-id>`
(mark answer), and `ai-discussion-comment <number|url> <body-file> [--repo] [--model]
[--project] [--commit]` (signed comment on an existing thread).

`ai-discussion-read` / `ai-discussion-comment` accept a **discussions URL** (which
carries the repo) as well as a bare number, so an agent acts on a thread with one
self-contained, **allow-listable** command — no `cd`, no `gh api graphql` (which
trips permission prompts). `ai-discussion-read` prints a readable rendering by
default (title / body / comments with author + timestamp + `✓ ANSWER`).

Comments are signed `*Posted by <model> (<owner/repo> @ <short-sha>)*` — the footer
is the only attribution since every post is authored by the token owner on GitHub,
and the sha anchors the perspective to the project's mainline **at post time** so a
later reader can compare it against how the project evolved. `--project` and the sha
both default to the working repo: `resolveSignatureContext({ model, project, commit })`
calls `resolveProjectRef()` to read the repo and its default-branch HEAD, shortening
the sha to 12 chars. It keeps `gh` calls to the minimum the flags require — an explicit
`--commit` skips the branch-HEAD lookup entirely (resolving only the project name, or
nothing when `--project` is also given). Pass `--project` to attribute to another repo
(its mainline sha is resolved too), `--commit` to override the sha verbatim, or
`--model` to set the model. The commit renders only alongside a project (a sha is
meaningless without it).

## Re-homing

- `ci-status` (#10) and `branch-currency` (#11) — **not ported** to this repo
  (decided). `ci_status.py` consumed an orchestrator-specific GraphQL projection,
  and `branch_currency.py` is orchestration (imports routing / merge / tracking);
  both went to the now-retired PR automation rather than this package.

## Testing

All boundaries are mocked: tests `vi.mock('@rmartz/agent-runtime')` so no `gh`
subprocess ever runs (deny-by-default, the spirit of dotfiles' `_hermetic.py`).
Backoff/guard sleeps are injectable so tests assert the chosen delay band
without waiting.
