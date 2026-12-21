---
type: Skill
title: dependabot-fix-issue
description: Judgment for turning a red Dependabot bump that needs a code change into a deduped, linkable fix issue — not the Dependabot mechanics, which are out of scope.
resource: skills/dependabot-fix-issue.md
tags: [issues, dependabot, judgment, ci]
---

# dependabot-fix-issue

When a Dependabot version bump goes red because the new version needs an
accompanying **code change** (a new lint rule, a renamed API, a stricter type, a
compatibility shim), this skill is the judgment for filing a clear fix issue:
first rule out non-fixable infrastructure failures, flakes and merge holds (a red
check that only waits on a label, a sign-off or a branch update), classify _why_ the
bump needs a change, then author a deduped issue carrying the `Fixes Dependabot
PR #<N>` back-link and the manifest-scope guidance (bundle the offending package
bump into the fix PR by default — closing the regression window between the fix
merging and Dependabot's bump — keeping the manifest change minimal).

It owns only the **judgment**. The Dependabot _mechanics_ (sweep, spawn fix PR,
rebase/recreate, merge arbitration) are explicitly out of
scope.

## Backed by the library

The craft is mechanized in `@rmartz/issues`:
`buildDependabotFixIssue` renders the title + body, and
`createDependabotFixIssue` dedups (via `findOpenIssue` on the stable
`Dependabot #<N>` title fragment) and creates the issue through `@rmartz/github`,
soft-failing to `null`.

## Runner-agnostic emission

Like every ai-tools skill, this describes the judgment and expresses a verdict
(draft an issue, or "no fix issue warranted"); it does **not** bake in a
coordinator's outcome marker or its own posting. Direct-harness mode posts via
`@rmartz/github`.

## See also

- Library: [`@rmartz/issues`](../packages/issues.md).
- Sibling authoring skill: [`create-issue`](./create-issue.md).
