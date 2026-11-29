# Changelog

## [0.25.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.24.0...bootstrap-v0.25.0) (2026-11-29)


### Features

* **bootstrap:** fire the golden pr-policy caller on auto-merge arm/disarm ([#452](https://github.com/rmartz/ai-tools/issues/452)) ([ed1cede](https://github.com/rmartz/ai-tools/commit/ed1cedec5eab454a8d4d4574880850d803306fcf))

## [0.24.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.23.0...bootstrap-v0.24.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* **reporting:** require a configured tracking ledger repo instead of a built-in default ([#442](https://github.com/rmartz/ai-tools/issues/442))

### Features

* **reporting:** require a configured tracking ledger repo instead of a built-in default ([#442](https://github.com/rmartz/ai-tools/issues/442)) ([8136d50](https://github.com/rmartz/ai-tools/commit/8136d503448e80f7464f9300916166964cb65f7b))

## [0.23.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.6...bootstrap-v0.23.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* **github:** require a configured Discussions repo instead of a built-in default ([#441](https://github.com/rmartz/ai-tools/issues/441))

### Features

* **github:** require a configured Discussions repo instead of a built-in default ([#441](https://github.com/rmartz/ai-tools/issues/441)) ([48d575b](https://github.com/rmartz/ai-tools/commit/48d575b56e0425a2b3db6847c7b1a91032c8702b))

## [0.22.6](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.5...bootstrap-v0.22.6) (2026-11-27)


### Bug Fixes

* **bootstrap:** stop seeding the retired pr-lifecycle golden workflow ([#437](https://github.com/rmartz/ai-tools/issues/437)) ([0c932b4](https://github.com/rmartz/ai-tools/commit/0c932b405b5ea8dca43dab0af69b90d25753b1b4))

## [0.22.5](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.4...bootstrap-v0.22.5) (2026-11-13)


### Bug Fixes

* **bootstrap:** ignore semver-major @types/node bumps in the seeded Dependabot config ([#420](https://github.com/rmartz/ai-tools/issues/420)) ([e1565b5](https://github.com/rmartz/ai-tools/commit/e1565b56290e3bee54e49648cd4fbba92732588e))

## [0.22.4](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.3...bootstrap-v0.22.4) (2026-10-26)


### Bug Fixes

* say UAT is skipped by choice, not for lack of anything to test ([#404](https://github.com/rmartz/ai-tools/issues/404)) ([a02b44d](https://github.com/rmartz/ai-tools/commit/a02b44d34a36951eda618b82207fe3f06529a6e6))

## [0.22.3](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.2...bootstrap-v0.22.3) (2026-10-21)


### Bug Fixes

* **bootstrap:** drop the private-repo reference from the golden pr-lifecycle caller ([#399](https://github.com/rmartz/ai-tools/issues/399)) ([0a04b88](https://github.com/rmartz/ai-tools/commit/0a04b88a9aa3f4c52bf238d490184db31874fb61))

## [0.22.2](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.1...bootstrap-v0.22.2) (2026-10-19)


### Bug Fixes

* **bootstrap:** grant actions: write in the golden repo-hygiene workflow ([#392](https://github.com/rmartz/ai-tools/issues/392)) ([6cab5a0](https://github.com/rmartz/ai-tools/commit/6cab5a0cb55ea4ad6e585c243005fe4482ef8491))

## [0.22.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.22.0...bootstrap-v0.22.1) (2026-10-19)


### Bug Fixes

* **bootstrap:** seed rmartz/pr-lifecycle-action v4.2.2 ([#386](https://github.com/rmartz/ai-tools/issues/386)) ([4adf2a7](https://github.com/rmartz/ai-tools/commit/4adf2a7d534fb102c56f3e821872d1dfab57e671))

## [0.22.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.21.0...bootstrap-v0.22.0) (2026-10-16)


### Features

* **bootstrap:** seed pr-policy with the Dependabot ci retitle ([#384](https://github.com/rmartz/ai-tools/issues/384)) ([12cd25b](https://github.com/rmartz/ai-tools/commit/12cd25b968fe9c8901a214a2072b6bbc71f95547))

## [0.21.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.20.0...bootstrap-v0.21.0) (2026-10-15)


### Features

* **bootstrap:** run golden pr-lifecycle with the rmartz-merge-bot App token ([#382](https://github.com/rmartz/ai-tools/issues/382)) ([b583825](https://github.com/rmartz/ai-tools/commit/b58382581911730d9ab93dfd1a5e1c60cb972eac))

## [0.20.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.19.0...bootstrap-v0.20.0) (2026-10-14)


### Features

* **bootstrap:** mint an rmartz-merge-bot App token in the golden bot-automerge workflow ([#379](https://github.com/rmartz/ai-tools/issues/379)) ([8c4c379](https://github.com/rmartz/ai-tools/commit/8c4c379674f1595f0bfa04fa6fbf30a52c608885))

## [0.19.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.18.0...bootstrap-v0.19.0) (2026-10-08)


### Features

* **bootstrap:** seed the pr-lifecycle caller in labels-only mode ([#369](https://github.com/rmartz/ai-tools/issues/369)) ([176e4e4](https://github.com/rmartz/ai-tools/commit/176e4e4210c8087d3e1e500c58b15b5678fe4485))

## [0.18.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.17.1...bootstrap-v0.18.0) (2026-10-07)


### Features

* **bootstrap:** seed Dependabot groups that give each major its own PR ([#364](https://github.com/rmartz/ai-tools/issues/364)) ([7aad739](https://github.com/rmartz/ai-tools/commit/7aad7390d1e4441f38dfb916b6f5e10a138f4500))

## [0.17.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.17.0...bootstrap-v0.17.1) (2026-10-04)


### Bug Fixes

* **bootstrap:** match merge-safety label colors and descriptions to labels.yml ([#354](https://github.com/rmartz/ai-tools/issues/354)) ([4b150fd](https://github.com/rmartz/ai-tools/commit/4b150fdafac140f010ae33d25317dc7254b0f288))

## [0.17.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.16.0...bootstrap-v0.17.0) (2026-10-02)


### Features

* **bootstrap:** seed the pr-policy caller instead of pr-title-lint ([#353](https://github.com/rmartz/ai-tools/issues/353)) ([5bc7235](https://github.com/rmartz/ai-tools/commit/5bc7235afde9fc074042b2196445d93ae0b109f7))

## [0.16.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.15.1...bootstrap-v0.16.0) (2026-10-01)


### Features

* **bootstrap:** seed the merge-safety-action consumer instead of the reusable-workflow caller ([#349](https://github.com/rmartz/ai-tools/issues/349)) ([8452938](https://github.com/rmartz/ai-tools/commit/84529389a8bc8209199e7fe2f5b76b8351c8944d))

## [0.15.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.15.0...bootstrap-v0.15.1) (2026-09-30)


### Bug Fixes

* **bootstrap:** seed repo-hygiene-action v3.2.0 with statuses: write ([#337](https://github.com/rmartz/ai-tools/issues/337)) ([cac35f0](https://github.com/rmartz/ai-tools/commit/cac35f04910f5ec69c2025423ebb881517a883f2))

## [0.15.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.14.3...bootstrap-v0.15.0) (2026-09-30)


### Features

* **bootstrap:** seed a golden pr-title-lint workflow ([#338](https://github.com/rmartz/ai-tools/issues/338)) ([d0425da](https://github.com/rmartz/ai-tools/commit/d0425dad6911d47f7dc35e2a7bd0e74b1a5e4b36))

## [0.14.3](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.14.2...bootstrap-v0.14.3) (2026-09-29)


### Bug Fixes

* **bootstrap:** seed bot-automerge with v2.1.1 and the BOT_AUTOMERGE_TOKEN PAT ([#332](https://github.com/rmartz/ai-tools/issues/332)) ([7b4e6a0](https://github.com/rmartz/ai-tools/commit/7b4e6a03bd39416a6b35b91e2f874193eecf5231))

## [0.14.2](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.14.1...bootstrap-v0.14.2) (2026-09-29)


### Bug Fixes

* **bootstrap:** seed merge-safety v0.10.0 caller with statuses: write ([#330](https://github.com/rmartz/ai-tools/issues/330)) ([80b4fcf](https://github.com/rmartz/ai-tools/commit/80b4fcf96ecbcb613d518e5d966bc73866cf40d8))

## [0.14.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.14.0...bootstrap-v0.14.1) (2026-09-24)


### Bug Fixes

* **bootstrap:** seed bot-automerge at action v1.1.1 with a fork-PR skip ([#320](https://github.com/rmartz/ai-tools/issues/320)) ([1f4b400](https://github.com/rmartz/ai-tools/commit/1f4b400788952f8028b24bddb68e2290edb520c9))

## [0.14.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.13.0...bootstrap-v0.14.0) (2026-09-23)


### ⚠ BREAKING CHANGES

* **bootstrap:** seed bot-automerge.yml as a bot-automerge-action composite-action consumer ([#309](https://github.com/rmartz/ai-tools/issues/309))

### Features

* **bootstrap:** seed bot-automerge.yml as a bot-automerge-action composite-action consumer ([#309](https://github.com/rmartz/ai-tools/issues/309)) ([1dffbb2](https://github.com/rmartz/ai-tools/commit/1dffbb28d1f3f17d9bcd693f4fd01489e2886a1c))


### Bug Fixes

* **bootstrap:** stop seeding the ci-change-guard golden workflow ([#317](https://github.com/rmartz/ai-tools/issues/317)) ([9372588](https://github.com/rmartz/ai-tools/commit/93725883fc7bd5ea7c5bac6d3395106a292497e8))

## [0.13.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.12.1...bootstrap-v0.13.0) (2026-09-23)


### Features

* **bootstrap:** seed a ci-change-guard golden workflow ([#305](https://github.com/rmartz/ai-tools/issues/305)) ([b1f9efc](https://github.com/rmartz/ai-tools/commit/b1f9efcd8e508b651c4c83191d21312395d959f4))

## [0.12.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.12.0...bootstrap-v0.12.1) (2026-09-22)


### Bug Fixes

* **bootstrap:** seed the merge-safety caller on pull_request_target + check_suite ([#288](https://github.com/rmartz/ai-tools/issues/288)) ([04900ea](https://github.com/rmartz/ai-tools/commit/04900eac16d2d498deb2a79ec927bed63ab1c96c))

## [0.12.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.11.0...bootstrap-v0.12.0) (2026-09-21)


### ⚠ BREAKING CHANGES

* **bootstrap:** make bootstrap new-repo-init-only — delete golden-sync and the manage policy ([#285](https://github.com/rmartz/ai-tools/issues/285))

### Code Refactoring

* **bootstrap:** make bootstrap new-repo-init-only — delete golden-sync and the manage policy ([#285](https://github.com/rmartz/ai-tools/issues/285)) ([c760d00](https://github.com/rmartz/ai-tools/commit/c760d00d8259b75903745b1f92cc4f7c7c40e6fb))

## [0.11.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.10.0...bootstrap-v0.11.0) (2026-09-19)


### ⚠ BREAKING CHANGES

* **bootstrap:** migrate golden repo-hygiene.yml to the rmartz/repo-hygiene-action composite action ([#279](https://github.com/rmartz/ai-tools/issues/279))

### Features

* **bootstrap:** migrate golden repo-hygiene.yml to the rmartz/repo-hygiene-action composite action ([#279](https://github.com/rmartz/ai-tools/issues/279)) ([5fdb124](https://github.com/rmartz/ai-tools/commit/5fdb1240b3724c350e6b94c5cb0ec02487163db8))

## [0.10.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.9.0...bootstrap-v0.10.0) (2026-09-19)


### ⚠ BREAKING CHANGES

* **merge-safety:** consume rmartz/merge-safety reusable workflow, retire the in-repo copy ([#268](https://github.com/rmartz/ai-tools/issues/268))

### Features

* **merge-safety:** consume rmartz/merge-safety reusable workflow, retire the in-repo copy ([#268](https://github.com/rmartz/ai-tools/issues/268)) ([8b35f65](https://github.com/rmartz/ai-tools/commit/8b35f6536eaf9cb9149d4662e78f1dd37b49328c))

## [0.9.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.8.0...bootstrap-v0.9.0) (2026-09-18)


### ⚠ BREAKING CHANGES

* **bootstrap:** adopt @rmartz/bot-automerge — seed the reusable-workflow caller, retire the inline auto-merge ([#270](https://github.com/rmartz/ai-tools/issues/270))

### Features

* **bootstrap:** adopt @rmartz/bot-automerge — seed the reusable-workflow caller, retire the inline auto-merge ([#270](https://github.com/rmartz/ai-tools/issues/270)) ([d0129f9](https://github.com/rmartz/ai-tools/commit/d0129f996e2fcc48b71ab5f642847f41a9cc15a2))

## [0.8.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.7.0...bootstrap-v0.8.0) (2026-09-16)


### ⚠ BREAKING CHANGES

* **bootstrap:** seed repo-hygiene.yml as the reusable-workflow caller ([#261](https://github.com/rmartz/ai-tools/issues/261))

### Features

* **bootstrap:** seed repo-hygiene.yml as the reusable-workflow caller ([#261](https://github.com/rmartz/ai-tools/issues/261)) ([48ec987](https://github.com/rmartz/ai-tools/commit/48ec987a48b13b4cebd711a8cc002faa5c3fdd99))

## [0.7.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.6.0...bootstrap-v0.7.0) (2026-09-16)


### ⚠ BREAKING CHANGES

* **bootstrap:** stop seeding stale .eslintignore and retire existing ones (ESLint 10) ([#254](https://github.com/rmartz/ai-tools/issues/254))

### Bug Fixes

* **bootstrap:** stop seeding stale .eslintignore and retire existing ones (ESLint 10) ([#254](https://github.com/rmartz/ai-tools/issues/254)) ([f0b5487](https://github.com/rmartz/ai-tools/commit/f0b5487b4542256a3107f2c422a060d3dd80d52e))

## [0.6.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.5.0...bootstrap-v0.6.0) (2026-09-16)


### ⚠ BREAKING CHANGES

* **bootstrap:** machine-enforce gate-before-go-live for the auto-merge workflow ([#249](https://github.com/rmartz/ai-tools/issues/249))

### Features

* **bootstrap:** add a read-only fleet audit of the auto-merge gate ([#246](https://github.com/rmartz/ai-tools/issues/246)) ([56ae0ea](https://github.com/rmartz/ai-tools/commit/56ae0ead739a1da13fff6777d3df477fd28cc10c))
* **bootstrap:** machine-enforce gate-before-go-live for the auto-merge workflow ([#249](https://github.com/rmartz/ai-tools/issues/249)) ([1b81ef5](https://github.com/rmartz/ai-tools/commit/1b81ef5948e8cdbed155354a30a4b4f1c63cb7db))
* **bootstrap:** seed a golden-sync workflow so golden updates reach the fleet without re-bootstrap ([#250](https://github.com/rmartz/ai-tools/issues/250)) ([dfff939](https://github.com/rmartz/ai-tools/commit/dfff939a68cd9f498c82fcd4d4ae04b59af2aa23))

## [0.5.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.4.0...bootstrap-v0.5.0) (2026-09-16)


### ⚠ BREAKING CHANGES

* **bootstrap:** provision the auto-merge gate via a Ruleset, not classic branch protection ([#241](https://github.com/rmartz/ai-tools/issues/241))

### Features

* **bootstrap:** provision the auto-merge gate via a Ruleset, not classic branch protection ([#241](https://github.com/rmartz/ai-tools/issues/241)) ([213635c](https://github.com/rmartz/ai-tools/commit/213635c88c687e9ccaaf71b81438186678776027))

## [0.4.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.3.1...bootstrap-v0.4.0) (2026-09-15)


### ⚠ BREAKING CHANGES

* **pr-review:** narrow merge-safety label triggers to `breaking change` + skip closed/merged PRs ([#230](https://github.com/rmartz/ai-tools/issues/230))
* **config:** stop seeding .git-worktrees/ into golden ignore files ([#223](https://github.com/rmartz/ai-tools/issues/223))

### Features

* **bootstrap:** confirm/apply squash-merge setting in the auto-merge gate + refresh /bootstrap skill ([#227](https://github.com/rmartz/ai-tools/issues/227)) ([379d499](https://github.com/rmartz/ai-tools/commit/379d4998f0403bba0f7582f6ad7880f7a4192b46))
* **bootstrap:** enforce conventional-commit subjects on main — squash-title verifier + post-merge tripwire ([#225](https://github.com/rmartz/ai-tools/issues/225)) ([8f68126](https://github.com/rmartz/ai-tools/commit/8f68126ffd86d123325031d442da3761e1d71747))


### Bug Fixes

* **pr-review:** narrow merge-safety label triggers to `breaking change` + skip closed/merged PRs ([#230](https://github.com/rmartz/ai-tools/issues/230)) ([a1d576a](https://github.com/rmartz/ai-tools/commit/a1d576a05b1092e5bbef76176c68b4a49d50d6a1))


### Miscellaneous Chores

* **config:** stop seeding .git-worktrees/ into golden ignore files ([#223](https://github.com/rmartz/ai-tools/issues/223)) ([0df22f7](https://github.com/rmartz/ai-tools/commit/0df22f74e244de6e25a2726f73ce7f0b40255a3b))

## [0.3.1](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.3.0...bootstrap-v0.3.1) (2026-09-15)


### Bug Fixes

* **deps:** use caret ranges for internal [@rmartz](https://github.com/rmartz) dependencies ([#221](https://github.com/rmartz/ai-tools/issues/221)) ([15d5da6](https://github.com/rmartz/ai-tools/commit/15d5da650020ee499b18054ecceb56aed94bfd99))

## [0.3.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.2.0...bootstrap-v0.3.0) (2026-09-14)


### ⚠ BREAKING CHANGES

* **bootstrap:** manage golden workflow files + Dependabot auto-merge gate verifier ([#196](https://github.com/rmartz/ai-tools/issues/196))

### Features

* **bootstrap:** manage golden workflow files + Dependabot auto-merge gate verifier ([#196](https://github.com/rmartz/ai-tools/issues/196)) ([6df44f9](https://github.com/rmartz/ai-tools/commit/6df44f9de3bf8aa7d0d62d3ae3c85729ac245221))

## [0.2.0](https://github.com/rmartz/ai-tools/compare/bootstrap-v0.1.1...bootstrap-v0.2.0) (2026-09-14)


### Features

* complete repo/cwd targeting across every ai-* CLI ([#179](https://github.com/rmartz/ai-tools/issues/179)) ([7606572](https://github.com/rmartz/ai-tools/commit/7606572257cfd98fd36174c2320ccec9fe8441fb))
