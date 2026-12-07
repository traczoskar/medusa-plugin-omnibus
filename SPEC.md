# Behaviour specification

This document defines what the plugin records and what it returns. Every
scenario below has a test, except those marked *(planned)*. Scenarios marked
*(integration)* run against Postgres, some of them against a Medusa
instance; the rest are unit tests in `unit-tests/`.

## Legal basis

- Article 6a of Directive 98/6/EC, added by Directive (EU) 2019/2161.
- European Commission guidance on Article 6a (2021/C 526/02).

The prior price of a reduction is the lowest price applied during a period
of not less than 30 days before the reduction. When a product has been on
offer for a shorter time, the reference covers that shorter period.

## Definitions

- **Unit price**: the price of one unit. Prices with `min_quantity` above 1
  (quantity tiers) are not unit prices.
- **History key**: variant, currency, region (for a price that applies only
  in one region) and price list. A key without a price list holds the base
  price; a key without a region holds the price of the whole currency.
- **History row**: one amount of one key over a half-open interval
  `[valid_from, valid_to)`. `valid_to: null` means no planned end. Each row
  also stores its source: `base`, `sale` or `override`.
- **Effective price**: the unit price a customer pays at a given moment,
  computed from every row in effect then (see below).
- **Reduction step**: the moment a new effective price starts. Its start is
  `as_of`.
- **Window**: the `windowDays` (default 30) full calendar days before the
  day of `as_of`, in the configured time zone. The window ends at local
  midnight of the reduction day.

## Sources

- The base price: a price outside any price list, for one unit, in a
  tracked currency, with no rules or with a single `region_id` rule (a
  region price).
- Price lists of a tracked type (`sale` and `override` by default) with
  status `active` and no rules. A list with any rule (customer group, sales
  channel or anything else) is not a public price and is skipped. Its
  prices follow the same rules as base prices.
- A price with any other rule is not a public price and is skipped.
- When one key has several unit prices (`min_quantity` 1 and none), the
  lowest counts, as in Medusa. A price whose amount, currency, rules or
  `min_quantity` cannot be read is skipped.
- A price list whose `starts_at` or `ends_at` is set but cannot be read is
  treated as missing, so its rows stop applying (S35).
- A list row runs from the list's `starts_at` (or the sync time) to its
  `ends_at` (or no end).

## Effective price

Follows Medusa's own price selection. The rows in effect are ordered: a
region price before a price of the whole currency, then the lower amount.
Region rows count only when the storefront passes its region.

1. The first list price is an `override`: that price, even when it is above
   the base price.
2. It is a `sale`: the sale price, or the original price when that is
   lower. The original price is the first `override` price, otherwise the
   first base price.
3. No list price in effect: the first base price.

A row whose interval ends at or before its start never applied and is
ignored. Touching stretches with the same effective price at the currency's
precision are one step.

## Recording rules

- A sync owns a scope: a variant's base prices, a whole price list, or some
  variants of a price list. It reads the catalog, then rewrites the keys of
  that scope from now on. Rows that ended before the sync never change.
- No row starts in the past. A price that should have started earlier
  starts at the sync time.
- A row that started at the sync time and no longer matches is removed
  instead of ending with zero length. So is a future row that no longer
  matches.
- The sync time is the database clock when the sync writes, read after
  it takes its locks.
- Syncs that share a scope run one after another. The workflow step holds
  Medusa's lock (Locking module) on the scope while it reads the catalog
  and writes, so the last sync wins. No database transaction stays open
  while the catalog is read. The write also takes a Postgres advisory lock
  per scope, so concurrent writes never break the history.
- A sync of some prices of a price list reads only those prices. A list
  that is not recorded (not active, with rules, or of an untracked type) is
  read without its prices.
- A write reads only the rows of its scope that apply now or later; rows
  that ended never change (N5).
- A full sync syncs, in batches, every live variant and price list together
  with every one that still has a row in effect now or later; for those
  that no longer exist, that ends the row. It runs once on the first
  `db:migrate` after installation, every day (option `reconcile`), and on
  `POST /admin/omnibus/reconcile`. A failed batch does not stop the rest;
  a failure to read the ids stops the sync.
- A product the options exclude (`excludeProductTags`, `excludeGiftCards`)
  wants no rows: a sync of one of its variants owns every row of the
  variant, so they all end, and a price list sync leaves its prices out.
  The sync decides it under the locks, when it reads the prices. The
  store route leaves its variants out. When the options exclude products,
  a variant without a row in effect also syncs the price lists that price
  it, so a product that is no longer excluded gets its sale prices back.
- A sync that changes rows emits `omnibus.prices.updated` with the
  products of the changed rows after the write, in messages of at most
  500 products.

## Reference rules

1. The reference is the lowest effective price from the start of the window
   until the step starts: every step that overlaps the window, and the
   steps earlier on the reduction day. A second reduction on one day cites
   the price before it.
2. Label `full_window` when a price applied at every moment of the window,
   otherwise `partial_window` (the product is newer than the window, was
   off sale for part of it, or came back on the reduction day).
3. No price in that period: `null`.

The reference is returned even when the current price is not below it. Only
the storefront knows when it announces a reduction, and it must show the
reference whenever it does.

## Scenarios

| # | Given | Expected |
|---|---|---|
| S1 | No history | `null` |
| S2 | The price never changed | `null` |
| S3 | A drop after a stable price | lowest price in the window, `full_window` |
| S4 | Steps 100, 90, 80 | at the 80 step the reference is 90 |
| S5 | Offering shorter than the window | lowest price since the first record, `partial_window` |
| S6 | Reduction on launch day | lowest price before the step, `partial_window` |
| S7 | Two rows of the reduced amount one millisecond apart | one step; neither is the reference |
| S8 | Price list with a future `starts_at` | a future row; the price applies from its start |
| S9 | Price list reaches `ends_at` | the base price applies again; the sale price stays in the next window |
| S10 | Price list deleted or set to `draft` | its open rows end |
| S11 | Price list with a customer group rule | skipped |
| S12 | Price with `min_quantity` 2 | skipped |
| S13 | Two currencies | independent histories |
| S14 | Reduction on a daylight saving change day | the window still ends at local midnight |
| S15 | JPY and KWD amounts | compared at 0 and 3 decimals |
| S16 | Two concurrent syncs of one scope *(integration)* | each reads prices only while it holds the scope's lock; one open row per key, no overlap |
| S17 | A price changed without an event *(integration)* | the next full sync records it; unchanged prices are not recorded again |
| S18 | A future list row whose list goes away before it starts | the row is removed and never counts as a price |
| S19 | A future list moved to another start | the future row moves with it |
| S20 | A list whose `starts_at` is in the past | its row starts at the sync time |
| S21 | A price increase | the reference is still returned |
| S22 | A sale priced above the base price | customers pay the base price |
| S23 | An override priced above the base price | customers pay the override price |
| S24 | List prices change for one variant *(integration)* | only that variant's rows change |
| S25 | A variant removed through a product update *(integration)* | its open rows end |
| S26 | A draft product, a product outside the key's sales channels, an unknown id *(integration)* | left out of the store response |
| S27 | A region price *(integration)* | its own history; it applies above the currency price when the storefront passes the region |
| S28 | A product back on sale on the reduction day after a gap longer than the window | the lowest price of that day before the step, `partial_window` |
| S29 | Two unit prices of one key (`min_quantity` 1 and none) | the lower one is recorded |
| S30 | No price for part of the window | the lowest price in the window, `partial_window` |
| S31 | A reduction on a day whose local midnight is skipped by a clock change | the window ends at the first moment of that day |
| S32 | A burst of concurrent syncs with the Postgres locking provider and `maxConcurrentSyncs: 2` *(integration)* | all finish; one open row per key |
| S33 | Two reductions on one day: 100, then 70 at 09:00, then 60 at 15:00 | at the 60 step the reference is 70 |
| S34 | A variant or price list deleted without an event *(integration)* | the next full sync ends its open rows |
| S35 | A price list with a `starts_at` or `ends_at` that cannot be read | treated as missing: its rows stop applying |
| S36 | A product on a sale list gets a tag in `excludeProductTags`, then loses it *(integration)* | its base, sale and promotion rows end and the store leaves it out; without the tag its base and sale prices are recorded again at once |
| S37 | A gift card with `excludeGiftCards` *(integration)* | no history |
| S38 | A price list price added, then the same variant synced with no change *(integration)* | one `omnibus.prices.updated` for its product; none for the sync without a change |

## Promotions

Applies only with `promotions: true`. With the option off no promotion
counts, so a sync ends the open promotion rows it touches.

- **Promotion row**: a discount of one promotion on one product over a
  half-open interval, with its type (`percentage` or `fixed`), value and
  currency (`null` for a percentage, which applies in every currency).
- A promotion counts when it is `active`, has budget left, and is automatic
  or has a code `promotionCodes` counts or its metadata marks public
  (`omnibus_public: true`). It is left out when its discount of
  one unit depends on the cart or the customer: cart rules, buy-get,
  shipping, a campaign budget per customer, a fixed amount across the
  cart, `allocation: once`, a target rule the plugin cannot evaluate, or a
  fixed amount whose tax setting differs from the prices of its currency.
- A row runs from the campaign's `starts_at` (or the sync time) to its
  `ends_at`, and never starts before the sync that records it.
- The effective price is the catalog price (see above) with the promotions
  in effect applied in Medusa's order: the higher value first, each on what
  the previous ones left, a fixed amount capped at it. It is rounded once
  to the currency's minor unit. A promotion's start and end are price
  steps like any other.
- The reduction is computed from the reference: `discount_percent` is
  rounded down, `savings_amount` is exact in minor units.

| # | Given | Expected |
|---|---|---|
| P1 | 120, then 100, then a 20% promotion | the promotion is a step: 80, reference 100; the store returns the promotion and the catalog price *(also integration)* |
| P2 | A 10% promotion on top of a 90 sale | 81, reference 90 |
| P3 | A 20% promotion that ended, then a sale of 85 within the window | the reference of the sale is the promotion price, 80 |
| P4 | 20% and 10% promotions | 72: each applies to what the other left |
| P5 | A product that is not discountable | no promotion applies |
| P6 | A category promotion and a product added to, then removed from the category *(integration)* | its rows open and end with the category |
| P7 | A code promotion *(integration)* | recorded only when `promotionCodes` lists its code |
| P8 | A promotion set to `inactive` *(integration)* | its open rows end; the catalog price applies again |
| P9 | A fixed amount in USD | the EUR price is unchanged |
| P10 | A promotion for a customer group *(integration)* | left out, with reason `cart_rules` |
| P11 | An order with a private code spends the budget of a campaign that also has an automatic promotion *(integration)* | on `order.placed`, the automatic promotion's rows end |
| P12 | Option `promotions` turned off *(integration)* | the full sync ends every open row; turned on again, it opens them again |
| P13 | A code promotion not in `promotionCodes`, then marked `omnibus_public: true` *(integration)* | no row, then a row from the update on |
| P14 | A product the options exclude *(integration, in S36)* | no promotion row, like a product that is not discountable |

## Invariants

Checked with property-based tests (fast-check):

- **N1**: a history key has at most one open row.
- **N2**: rows of one key never overlap and every row lasts a positive time.
- **N3**: the reference is the lowest effective price from the window
  start until the step, and it is `full_window` exactly when some price
  applied at every moment of the window. A price that starts after the step
  never changes it.
- **N4**: after a sync, a key holds exactly the desired price from the sync
  time on.
- **N5**: rows that ended by the time of a sync never change.
- **N6**: the effective timeline gives the effective price at every moment.
- **N7**: reading the recent history first, then from earlier windows, gives
  the same result as reading the whole history.
- **N8**: the database filter of a sync selects exactly the rows its scopes
  own.
- **N9**: with promotions, reading the recent history first gives the same
  result as reading the whole history.
- **N10**: the product selection of a promotion contains every product its
  target rules match, so a sync that reads only the selection records the
  same rows.
