# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
uses [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor
version may change the public API.

## [0.3.0] - 2026-12-07

### Added

- Promotions (opt-in, option `promotions`): automatic promotions and the
  public codes listed in `promotionCodes` (or every code that targets
  products, `"targeted"`) are recorded per product and applied on top of
  the catalog price in Medusa's order. Promotions that depend on the cart
  or the customer are left out. See the README.
- New table `omnibus_promotion_entry` (migration
  `Migration20261207141646`).
- Store route fields `catalog_amount`, `promotions`, `is_reduction`,
  `discount_percent` (rounded down) and `savings_amount`. The reduction is
  computed from the reference, also without promotions.
- Admin route `GET /admin/omnibus/promotions` and a Promotions section on
  the Omnibus page with the reason each promotion is left out, and a
  warning when promotions would count but the option is off.
- Option `reconcileSchedule`: a cron expression for the daily full sync,
  `"30 2 * * *"` by default, checked with `cron-parser` like Medusa's
  scheduler does. `cron-parser` is the plugin's first runtime dependency,
  in the same major version Medusa uses.
- Options `excludeProductTags` and `excludeGiftCards`: products with one of
  the tag values, or gift cards, get no history, and the store route
  leaves their variants out. The product widget says when a product is
  left out.
- A code promotion with `omnibus_public: true` in its metadata counts like
  a code in `promotionCodes`, so the admin can mark one without a deploy.
- Event `omnibus.prices.updated` with `{ product_ids }` after a sync
  changes the history, to refresh storefront caches. `OmnibusEvents` is
  exported from `medusa-plugin-omnibus/modules/omnibus`.
- A subscriber to `order.placed` that ends the rows of promotions whose
  limit or campaign budget the order used up.
- Workflow `recordPromotionHistoryWorkflow`, module methods
  `listPromotionHistory`, `listOpenPromotionIds` and
  `listPromotedProductIds`.

### Changed

- The product widget shows the promotions in the price now, and the
  report also checks variants reduced by a recorded promotion.
- The daily full sync and `POST /admin/omnibus/reconcile` also record
  promotions when the option is on, and end the open promotion rows when
  it is off. A failure of the prices part no longer stops the promotions
  part.

## [0.2.0] - 2026-12-07

### Added

- Admin widget on the product page: each variant per currency with the
  price now, the regular price, the reference, the sale status and the
  price steps of the window.
- Admin page "Omnibus": a report of sales whose regular price is above the
  reference, and a button that starts a full sync. It has its own sidebar
  icon, and the plugin has a logo in `docs/logo.svg`.
- Admin routes `GET /admin/omnibus/products/:id` and
  `GET /admin/omnibus/report`.
- Module methods `listCurrencyCodes` and `listSaleVariantIds`.
- Peer dependencies `@medusajs/admin-sdk`, `@medusajs/ui` and
  `@medusajs/js-sdk`, which every Medusa app with the admin already has.
- Option `admin` (default `true`): `false` hides the admin views and turns
  off their routes.
- `yarn typecheck` also checks the admin code.

### Changed

- README: what to do when the app seeds products in its own migration
  scripts, and a FAQ entry on pausing and resuming a sale.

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

[0.3.0]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/traczoskar/medusa-plugin-omnibus/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/traczoskar/medusa-plugin-omnibus/releases/tag/v0.1.0
