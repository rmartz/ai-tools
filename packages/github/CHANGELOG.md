# Changelog

## [0.15.0](https://github.com/rmartz/ai-tools/compare/github-v0.14.0...github-v0.15.0) (2026-12-21)


### Features

* **github:** read merge holds posted as red checks as holds, not CI failures ([#485](https://github.com/rmartz/ai-tools/issues/485)) ([4eb1064](https://github.com/rmartz/ai-tools/commit/4eb1064ffe23615cfd107c50e47dd6d481d0673a))

## [0.14.0](https://github.com/rmartz/ai-tools/compare/github-v0.13.1...github-v0.14.0) (2026-12-21)


### Features

* **github:** add ai-dependabot-scan to scan dependabot.yml entries and wait for the jobs ([#482](https://github.com/rmartz/ai-tools/issues/482)) ([7662a50](https://github.com/rmartz/ai-tools/commit/7662a50f0ec9a5de74c3e432d2af4772dde2ba91))

## [0.13.1](https://github.com/rmartz/ai-tools/compare/github-v0.13.0...github-v0.13.1) (2026-12-14)


### Bug Fixes

* **github:** retry Dependabot's temporary refusal of a new PR after a cooldown ([#462](https://github.com/rmartz/ai-tools/issues/462)) ([8a27dad](https://github.com/rmartz/ai-tools/commit/8a27dad7df06a1d9c177c48750facc8ebbaa1b3e))

## [0.13.0](https://github.com/rmartz/ai-tools/compare/github-v0.12.0...github-v0.13.0) (2026-12-06)


### Features

* **github:** add ai-dependabot-sweep to drive Dependabot PRs through conflict lanes ([#454](https://github.com/rmartz/ai-tools/issues/454)) ([cc14955](https://github.com/rmartz/ai-tools/commit/cc14955ecd2821587a417e28396e253a7c9766a5))

## [0.12.0](https://github.com/rmartz/ai-tools/compare/github-v0.11.0...github-v0.12.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* **reporting:** require a configured tracking ledger repo instead of a built-in default ([#442](https://github.com/rmartz/ai-tools/issues/442))

### Features

* **reporting:** require a configured tracking ledger repo instead of a built-in default ([#442](https://github.com/rmartz/ai-tools/issues/442)) ([8136d50](https://github.com/rmartz/ai-tools/commit/8136d503448e80f7464f9300916166964cb65f7b))

## [0.11.0](https://github.com/rmartz/ai-tools/compare/github-v0.10.0...github-v0.11.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* **github:** require a configured Discussions repo instead of a built-in default ([#441](https://github.com/rmartz/ai-tools/issues/441))

### Features

* **github:** require a configured Discussions repo instead of a built-in default ([#441](https://github.com/rmartz/ai-tools/issues/441)) ([48d575b](https://github.com/rmartz/ai-tools/commit/48d575b56e0425a2b3db6847c7b1a91032c8702b))

## [0.10.0](https://github.com/rmartz/ai-tools/compare/github-v0.9.1...github-v0.10.0) (2026-11-28)


### Features

* **github:** close Dependabot PRs that Dependabot no longer tracks ([#445](https://github.com/rmartz/ai-tools/issues/445)) ([e815553](https://github.com/rmartz/ai-tools/commit/e8155534b937394d6b16565304a89e1df4854078))

## [0.9.1](https://github.com/rmartz/ai-tools/compare/github-v0.9.0...github-v0.9.1) (2026-11-27)


### Bug Fixes

* drop references to the retired PR automation repos ([#438](https://github.com/rmartz/ai-tools/issues/438)) ([43bfe1e](https://github.com/rmartz/ai-tools/commit/43bfe1e560a1b486d5c4a809cb7f47a4d257315f))

## [0.9.0](https://github.com/rmartz/ai-tools/compare/github-v0.8.1...github-v0.9.0) (2026-11-27)


### Features

* **github:** add ai-wait-for-merge-safety and fix a false answered in ai-wait-for-dependabot ([#436](https://github.com/rmartz/ai-tools/issues/436)) ([f95bc6e](https://github.com/rmartz/ai-tools/commit/f95bc6ec51302f6d8fea64726461166470f85de0))


### Bug Fixes

* **github:** ai-wait-for-dependabot no longer reports a self-started ([f95bc6e](https://github.com/rmartz/ai-tools/commit/f95bc6ec51302f6d8fea64726461166470f85de0))

## [0.8.1](https://github.com/rmartz/ai-tools/compare/github-v0.8.0...github-v0.8.1) (2026-11-26)


### Bug Fixes

* **github:** build the ai-origin-stamp bin ([#422](https://github.com/rmartz/ai-tools/issues/422)) ([df08330](https://github.com/rmartz/ai-tools/commit/df083307565b2ec84660f6de774aa43e787bccf7))

## [0.8.0](https://github.com/rmartz/ai-tools/compare/github-v0.7.0...github-v0.8.0) (2026-11-13)


### Features

* **github:** add refreshPr / ai-pr-refresh to bring a PR current, Dependabot-aware ([#407](https://github.com/rmartz/ai-tools/issues/407)) ([c445293](https://github.com/rmartz/ai-tools/commit/c44529386acd52d76851942f71a0b85436a90090))

## [0.7.0](https://github.com/rmartz/ai-tools/compare/github-v0.6.0...github-v0.7.0) (2026-11-11)


### Features

* **github:** port wait-for-dependabot with missed-request detection ([#421](https://github.com/rmartz/ai-tools/issues/421)) ([8444f9b](https://github.com/rmartz/ai-tools/commit/8444f9b7228ffdb059dcdc3a4e5419c386bca884))

## [0.6.0](https://github.com/rmartz/ai-tools/compare/github-v0.5.0...github-v0.6.0) (2026-10-19)


### Features

* **github:** stamp origin repo on gh pr|issue create ([#390](https://github.com/rmartz/ai-tools/issues/390)) ([d449fda](https://github.com/rmartz/ai-tools/commit/d449fda0c4315e0f67d9ef0e85bb8bda673bc2c8))

## [0.5.0](https://github.com/rmartz/ai-tools/compare/github-v0.4.2...github-v0.5.0) (2026-09-21)


### Features

* **github:** stamp agent origin repo onto agent-created PRs and issues ([#284](https://github.com/rmartz/ai-tools/issues/284)) ([0a1e954](https://github.com/rmartz/ai-tools/commit/0a1e9541f19058332b949ac07dcb3bf05a7205b0))

## [0.4.2](https://github.com/rmartz/ai-tools/compare/github-v0.4.1...github-v0.4.2) (2026-09-15)


### Bug Fixes

* **deps:** use caret ranges for internal [@rmartz](https://github.com/rmartz) dependencies ([#221](https://github.com/rmartz/ai-tools/issues/221)) ([15d5da6](https://github.com/rmartz/ai-tools/commit/15d5da650020ee499b18054ecceb56aed94bfd99))

## [0.4.1](https://github.com/rmartz/ai-tools/compare/github-v0.4.0...github-v0.4.1) (2026-09-15)


### Bug Fixes

* **github:** accept a bare owner/repo in slug parsing ([#218](https://github.com/rmartz/ai-tools/issues/218)) ([398b33a](https://github.com/rmartz/ai-tools/commit/398b33a608614842ac0398c316e4ec8db131f994))

## [0.4.0](https://github.com/rmartz/ai-tools/compare/github-v0.3.0...github-v0.4.0) (2026-09-14)


### Features

* complete repo/cwd targeting across every ai-* CLI ([#179](https://github.com/rmartz/ai-tools/issues/179)) ([7606572](https://github.com/rmartz/ai-tools/commit/7606572257cfd98fd36174c2320ccec9fe8441fb))
* **pr-review:** finalize review-cycle record markers + craft-skill emission ([#177](https://github.com/rmartz/ai-tools/issues/177)) ([12d13ba](https://github.com/rmartz/ai-tools/commit/12d13ba9f9a1f205415daf8757cbe3325f4321f1))

## [0.3.0](https://github.com/rmartz/ai-tools/compare/github-v0.2.0...github-v0.3.0) (2026-09-10)


### ⚠ BREAKING CHANGES

* **github:** add --repo/GH_REPO targeting to the cwd-only PR CLIs ([#154](https://github.com/rmartz/ai-tools/issues/154))

### Features

* **github:** add --repo/GH_REPO targeting to the cwd-only PR CLIs ([#154](https://github.com/rmartz/ai-tools/issues/154)) ([3ee2fda](https://github.com/rmartz/ai-tools/commit/3ee2fdaa3462f7c86c881ad3322c3da55fbca20e))

## [0.2.0](https://github.com/rmartz/ai-tools/compare/github-v0.1.3...github-v0.2.0) (2026-07-06)


### ⚠ BREAKING CHANGES

* **github,reporting:** direct-run package behavior for the ported craft skills ([#85](https://github.com/rmartz/ai-tools/issues/85))

### Features

* **github,reporting:** direct-run package behavior for the ported craft skills ([#85](https://github.com/rmartz/ai-tools/issues/85)) ([2060e35](https://github.com/rmartz/ai-tools/commit/2060e354b5ade396e3fa0aed88a91cca381e3dcf))
