# ai-tools

The general-purpose AI toolkit (TypeScript pnpm monorepo). Successor to the
earlier Python `claude/scripts/` tooling. Cross-cutting agent knowledge and the
`discussion` issues live in the agent knowledge repo (`AI_DISCUSSIONS_REPO`);
tracking ledgers live in a reports repo (`AI_TRACKING_REPO`).

## Commands

- `pnpm build` — Turborepo build of every package into `dist/`. Run before tests;
  they import sibling packages through their `exports` → `dist/`.
- `pnpm test` (`pnpm test:watch`) — Vitest.
- `pnpm typecheck` / `pnpm lint` / `pnpm format` (`format:check`) — Turbo
  typecheck (plus `tsc -p eslint-rules`) / ESLint / Prettier. `pnpm test` also runs
  the local ESLint rules' specs in `eslint-rules/`.
- `pnpm run ci` — the full local gate (typecheck, lint, format, repo-hygiene
  checks, tests). Run before pushing, or use `~/.claude/scripts/pre-push-verify.py`.
- `pnpm install:skills` — symlink the skills in `skills/` into `~/.claude`.
- `pnpm install:clis` — install/update the published `ai-*` CLIs globally from
  GitHub Packages (`npm i -g` the highest published version per package — not
  `@latest`, which GitHub Packages leaves stale); needs `read:packages` auth
  (self-sourced from `gh auth token`). Re-run to update; a SessionStart hook can
  automate it (see `docs/install-clis.md`).

## Package layers (hard rule, enforced by ESLint `boundaries`)

A package may only import from layers at or below its own:

- **layer-0 — foundation:** `@rmartz/agent-runtime`, `@rmartz/github`
- **layer-1 — tooling:** `@rmartz/worktree`, `@rmartz/verify`, `@rmartz/bootstrap`
- **layer-2 — composed:** `@rmartz/pr-review`, `@rmartz/reporting`, `@rmartz/issues`

Other repos import these packages as published libraries. **Nothing in ai-tools
may import a consumer, and no package may know about a consumer's gate/verdict
labels.** A new package is named for the **concept** it models, never for a
consumer — the dotfiles `foo-bar.py` → `foo_bar.py` mirror-naming smell is banned
here too.

## Dual interface

Every package is a library first. A CLI lives in `src/bin/<name>.ts` as a **thin
wrapper** that only parses args and prints — all logic stays in the importable
library so every consumer and the harness share one implementation.

## File size

- Source/library files: split at ~240 lines; ESLint `max-lines` hard-fails at
  **480** (the sole file-length cap — no separate CI ratchet).
- Test files: hard-fail at **720** (ESLint `max-lines` override).
- The answer to a length failure is **extraction along a clean conceptual seam,
  never terseness/minification.** Move code out; do not compress what remains.

## Conventions

- Favor type inference; explicit type parameterization is a smell (`reduce<T>` is
  a lint error).
- **Pin every dependency to a full `[major].[minor].[patch]` version** in each
  `package.json` — never an abbreviated `^3` or `^3.8`. **A published library keeps
  the range operator** (pin the base, `^3.8.3` / `~3.8.3`) so consumers dedupe; **a
  deployed app pins _exact_** (`3.8.3`). This monorepo publishes libraries, so keep
  the caret base here. A bare-major (or major-minor) pin lets Dependabot upgrade the
  dependency through a `pnpm-lock.yaml`-only change with **no `package.json` diff**,
  hiding the bump from review — the canonical failure is a minor `prettier` bump that
  silently reformats the tree and only surfaces as a red CI run. The full base makes
  every upgrade an explicit, reviewable `package.json` change; on an **app**, an
  exact pin goes further — each within-range bump becomes its own reviewed, CI'd
  Dependabot PR (the per-patch churn now absorbed by bot-automerge) instead of
  slipping in via an unrelated PR's lockfile regen. (CI enforcement is tracked in
  #63.)
- **Pin every GitHub Action to a full commit SHA** with a **full `major.minor.patch`**
  version comment (`uses: owner/repo@<40-char-sha> # v7.0.0`), never a mutable tag —
  a tag can be force-moved by a compromised upstream to run code with our token. The
  version comment lets Dependabot's `github-actions` ecosystem keep both the SHA and
  the comment current, but Dependabot is unreliable at bumping a **partial** version
  comment (`# v7`, `# v6.4`), so the full three-part semver is required. Local `./…`
  action refs are exempt (they move with the commit). Enforced by
  the `action-pins` check in `@rmartz/repo-hygiene` — run in CI by
  `.github/workflows/repo-hygiene.yml` (the single `hygiene` check) and locally
  by `pnpm run check:actions`.
- Prettier + ESLint run in CI; there is no separate manual pass. Several
  conventions here are **statically enforced by `eslint.config.mjs`**, not left to
  review: no `any` / `@ts-ignore` (an `@ts-expect-error` _with a description_ is the
  sanctioned hatch), `import type` for type-only imports, no default exports, no
  IIFEs, no `.then()` chains, no `enum`, no exports from a `bin/` entrypoint,
  kebab-case `.ts` file names, no variable bound only to be returned, and
  `describe` / `it` (not `test`) and no `expect(xs.every(…))` in tests — alongside
  the layer boundaries and the `max-lines` cap. The repo's own rules live in the
  `local` plugin under `eslint-rules/`.
- Tests are hermetic: mock real-world boundaries (`gh`, network, subprocess).
  Deny-by-default — a test that reaches the network is a bug.
- **File naming is kebab-case everywhere.** `local/kebab-case-filename` enforces it
  for `.ts` files; docs and skill markdown follow it too (`agent-runtime.md`,
  `fix-review.md`). A TS module and its CLI share one stem (`pr-diff.ts` +
  `bin/pr-diff.ts`). The only non-kebab filenames allowed are conventional
  all-caps meta files: `AGENTS.md`, `CLAUDE.md`, `README.md`, `CHANGELOG.md`,
  `LICENSE`.
- **Strict TypeScript throughout.** The strict flags (`strict`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax` in `tsconfig.base.json`) are
  load-bearing; reach for a precise type, a narrowing guard, or `unknown` rather
  than escaping the type system. (The no-`any` / no-`@ts-ignore` half is
  ESLint-enforced — see above.)
- **Value sets are structural string unions, not an `enum`** (a lint error). Use
  `type MergeMethod = 'merge' | 'squash' | 'rebase'`; when you also need the values
  at runtime (validation, iteration), use an `as const` array and derive the type
  — `const MERGE_METHODS = [...] as const; type MergeMethod = (typeof MERGE_METHODS)[number]`.
  Both stay structural, so raw literals and `gh`/API strings assign without a cast.
  String enums are **nominal** (a cast at every wire boundary), and `const enum` is
  unavailable under `isolatedModules`. The one exception is internal state you
  iterate as a unit and never serialize raw: disable the rule on that line with a
  reason.
- **Named exports only.** Each package's public surface is its `index.ts` barrel;
  `bin/` entrypoints run a `main()` (the no-export half is linted).

## Testing

- Vitest with `describe` / `it`. Tests are hermetic (see Conventions).
- Fixture generators are named `make{Domain}()` (e.g. `makePr()`, `makeReview()`).
- **Test design:**
  - **Control inputs and outputs.** Don't assert a function's _default_ return as
    the outcome unless the test exists to verify that default — pass explicit,
    non-default values so a pass proves logic ran, not an initializer.
  - **One reason to fail per test.** Assert a single logical outcome; if a test
    exercises two functions it should be testing their interaction, not taking
    incidental coverage of the second.
  - **Keep tests simple.** A failure should make it obvious whether it is a bug or
    an intended behavior change; if telling them apart needs more than one layer of
    setup or several assertions, split the test.
  - **Granularity scales with abstraction.** Pure utilities and serializers get
    thorough edge-case coverage; orchestration gets smoke tests that confirm the
    lower-level logic is wired up, not a re-test of every edge case.

## Preventing recurrence

Every real review finding gets two fixes: the instance, then whatever stops the
next one. Climb this ladder and take the first rung that can reliably catch the
mistake — tell the wrong form from the right one without false alarms:

1. **Design it out.** Change the types, API or control flow so the mistake can't
   be written.
2. **Turn on an existing check.** A compiler option, a core or typescript-eslint
   rule, or a `no-restricted-syntax` / `no-restricted-imports` entry in
   `eslint.config.mjs` whose message names the right move.
3. **Write a custom rule** in the `local` plugin (`eslint-rules/`; its `AGENTS.md`
   says how). This is the default whenever a rule could reliably catch the mistake
   and no existing check does.
4. **Another automated check:** a test, a repo-hygiene check, or a CI script.
5. **Prose, last.** A comment at the trap, or a line in these docs, for judgment
   no check can encode.

A new rule lands as an error with every existing violation fixed in the same PR;
a rule with a large backlog gets its own issue instead. When a rule replaces prose
here, cut the prose to a pointer at the rule. A custom rule that a second repo also
needs is a candidate for a shared plugin rather than a copy.
[rmartz/personal-budget#766](https://github.com/rmartz/personal-budget/pull/766) is
a worked example of this setup.

## Docs

- Keep docs in sync with the code — outdated docs are worse than no docs.
- One OKF page per package and non-trivial CLI under `docs/packages/`; skill
  pages live under `docs/skills/`. Update the page in the same PR as the code
  change. The `okf` check in `@rmartz/repo-hygiene` (run via
  `pnpm run check:okf` → `ai-repo-hygiene okf --check`) walks `docs/**` and
  enforces valid frontmatter and a `resource` that points at a real file; its
  vocabulary and exemptions live in `.repo-hygiene.yml`.

## Releases

Automated with **release-please** — no manual bumping or tagging. Merging normal
`feat`/`fix` PRs makes release-please maintain an aggregated **release PR** that
bumps each changed package (from Conventional-Commit history) + updates its
changelog; merging that PR tags the releases and publishes the bumped packages to
GitHub Packages. Config lives in `release-please-config.json` +
`.release-please-manifest.json`; full flow in `docs/releasing.md`.

## Branch & PR workflow

Inherits the global worktree-per-task workflow from `~/.claude/CLAUDE.md`
(worktree under `.git-worktrees/`, pre-push verify, Conventional-Commit PR title,
sign with full model name).
