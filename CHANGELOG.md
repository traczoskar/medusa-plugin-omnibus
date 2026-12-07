# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
uses [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor
version may change the public API.

## [0.1.3] - 2026-12-07

### Changed

- README: what to do when the app seeds products in its own migration
  scripts, and a FAQ entry on pausing and resuming a sale. No code changes.

## [0.1.2] - 2026-12-07

### Changed

- README: a banner, a short introduction and an "At a glance" summary.
  No code changes.

## [0.1.1] - 2026-12-07

### Added

- Explicit `types` conditions in the package `exports`.
- `CONTRIBUTING.md`, a bug report template and Dependabot updates.
- A weekly CI run against the latest Medusa release.

### Changed

- Releases are published from CI through npm Trusted Publishing, with a
  provenance statement.
- GitHub Actions are pinned to commit SHAs.

## [0.1.0] - 2026-12-07

First release.

### Added

- Price history of every variant per currency and region: the base price
  and the prices of active, public `sale` and `override` price lists, as
  time intervals.
- Effective price over time, following Medusa's own price selection.
- `GET /store/omnibus/prices`: the current price and the reference price of
  each variant, with a `full_window` or `partial_window` label, for the
  current price step or a given `as_of`.
- Recording on product, variant and price list workflow events, with
  Medusa's locks around every sync and the database clock as its time.
- A full sync of every price: once on the first `db:migrate`, every day
  (option `reconcile`) and on `POST /admin/omnibus/reconcile`.
- `recordPriceHistoryWorkflow` for prices written outside Medusa's
  workflows, and the module's `listHistory`, `listRecordedVariantIds` and
  `listOpenHistoryIds`.
- Options `timeZone`, `currencies`, `windowDays`, `priceListTypes`,
  `maxConcurrentSyncs` and `reconcile`.
- TypeScript declarations.

[0.1.3]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/traczoskar/medusa-plugin-omnibus/releases/tag/v0.1.0
