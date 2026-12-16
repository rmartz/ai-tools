# Local ESLint rules

This directory is the `local` ESLint plugin: rules written for this repository,
registered in `index.ts` and enabled in `/eslint.config.mjs` as `local/<rule-name>`.
A rule here is the favored answer to a recurring review finding that no core,
typescript-eslint or `no-restricted-syntax` entry can catch (see "Preventing
recurrence" in the root `AGENTS.md`).

## Writing a rule

- One rule per file, `<rule-name>.ts`, exporting a camelCase constant built with
  `createRule` (`create-rule.ts`), with its spec beside it as `<rule-name>.test.ts`.
  Register it in `index.ts` (alphabetical) and enable it in the `local` block at the
  end of `/eslint.config.mjs`.
- Name the rule for what it forbids or requires (`no-…`, `require-…`) or the
  convention it keeps (`kebab-case-filename`). The doc comment says **why** the
  pattern is a problem; the message says what to do instead.
- The root config is not type-aware, so rules work from the syntax tree, file
  names and paths. A rule that would need type information is a design question:
  raise it in an issue first.
- Add an auto-fix (`fixable: 'code'`) whenever the correction is mechanical and
  safe. Report without fixing when the fix could lose a comment or change behavior.
- Node runs these files directly (type stripping), so imports name the `.ts` file
  and only erasable syntax is allowed. `pnpm run typecheck` checks them through
  `tsconfig.json` here.

## Testing a rule

- Use `ruleTester` from `rule-tester.ts`; it hooks `RuleTester` into Vitest.
- Cover the pattern's common shapes as `invalid` cases (with `output` for the
  auto-fix, or `output: null` where none is offered), including the exact code the
  finding was about, and the near misses it must leave alone as `valid` cases.
- Run the specs with `pnpm exec vitest run eslint-rules`; `pnpm test` includes them.

## Enabling a rule

- Enable it as `'error'` and fix every existing violation in the same PR, so
  `pnpm lint` stays clean. Run `pnpm exec eslint --fix .` for rules with an auto-fix.
- A rule with a large backlog gets its own PR; file an issue with the ready rule
  and the violation count instead of landing it as a warning.
- Then cut the root `AGENTS.md` prose the rule replaces down to a pointer at it.
