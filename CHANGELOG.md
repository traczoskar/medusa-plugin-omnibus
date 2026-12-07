# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
uses [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor
version may change the public API.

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

[0.1.0]: https://github.com/traczoskar/medusa-plugin-omnibus/releases/tag/v0.1.0
