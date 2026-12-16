# ai-tools

The general-purpose AI toolkit: a pnpm-workspace monorepo of TypeScript packages
that agents and automation use to work on GitHub repositories. Successor to the
earlier `claude/scripts/` Python tooling.

Each package exposes **both** a library API (imported by other repos and
automation) and, where useful, a CLI `bin` (invoked by the Claude Code harness).
The logic lives once in the library; the bin is a thin wrapper.

## Layers

Packages are organized into layers; a package may only import from layers at or
below its own. Enforced by `eslint-plugin-boundaries` (see `eslint.config.mjs`).

- **layer-0 — foundation:** `@rmartz/agent-runtime`, `@rmartz/github`
- **layer-1 — tooling:** `@rmartz/worktree`, `@rmartz/verify`, `@rmartz/bootstrap`
- **layer-2 — composed:** `@rmartz/pr-review`, `@rmartz/reporting`, `@rmartz/issues`

Consumers in other repos depend on these as published packages; nothing here
imports them. The dependency arrow is one-way.

## Develop

```sh
pnpm install
pnpm run ci        # typecheck + lint + format + okf + test
pnpm run test:watch
```

## CI gates (enforced from commit #1)

- **typecheck** — `tsc` across all packages and `eslint-rules/`
- **lint** — ESLint incl. layer boundaries, `max-lines` (480 src / 720 test — the sole file-length cap), no import cycles, and the repo-local rules in `eslint-rules/`
- **format** — Prettier check
- **OKF docs** — `pnpm run check:okf` / `ai-repo-hygiene okf --check` (every `docs/` page has valid frontmatter + a real resource)
- **test** — vitest (globbed discovery; no manual test list to fall out of sync), including the local rules' RuleTester specs

## Publishing & consuming (GitHub Packages, private)

Packages publish to GitHub Packages under the `@rmartz` scope (the scope must
match the repo owner). The [release workflow](.github/workflows/release.yml)
publishes changed packages when a `v*` tag is pushed; bump a package's `version`
to release it.

To **consume** these packages from another repo, add an
`.npmrc` and authenticate with a token that has `read:packages`:

```ini
@rmartz:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

- **Local dev:** a personal access token with `read:packages`.
- **CI:** the built-in `GITHUB_TOKEN` works for the _same_ repo's packages; for a
  _different_ repo, either grant the package "Actions
  access" to that repo (package settings → Manage Actions access) or use a PAT.
