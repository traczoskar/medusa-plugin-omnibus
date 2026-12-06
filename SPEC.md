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
- **History key**: variant, currency and, for a price list, its id. A key
  without a price list holds the base price.
- **History row**: one amount of one key over a half-open interval
  `[valid_from, valid_to)`. `valid_to: null` means no planned end. Each row
  also stores its source: `base`, `sale` or `override`.
- **Effective price**: the unit price a customer pays at a given moment,
  computed from every row in effect then (see below).
- **Reduction step**: the moment a new effective price starts. Its start is
  `as_of`.
- **Window**: the `windowDays` (default 30) full calendar days before the
  day of `as_of`, in the configured time zone. The window ends at local
  midnight of the reduction day, so a price that starts on that day is never
  part of it.

## Sources

- The base price: a price outside any price list, without rules, for one
  unit, in a tracked currency.
- Price lists of a tracked type (`sale` and `override` by default) with
  status `active` and no rules. A list with any rule (customer group, sales
  channel or anything else) is not a public price and is skipped.
- A list row runs from the list's `starts_at` (or the sync time) to its
  `ends_at` (or no end).

## Effective price

Follows Medusa's own price selection:

1. An `override` list is in effect: the lowest price of every list in
   effect, even when it is above the base price.
2. Otherwise a `sale` list is in effect: the lowest sale price, or the base
   price when that is lower.
3. Otherwise the base price.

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
- Syncs that share a scope run one after another under an advisory lock and
  read the catalog only after taking it, so the last sync wins.

## Reference rules

1. A price applied before the reduction day: the lowest effective price of
   every step that overlaps the window. Label `full_window` when the history
   covers the whole window, otherwise `since_first_record` (the history
   starts inside the window, so the reference covers the shorter period).
   When no price applied during the window at all, there is no reference
   (`null`).
2. Nothing applied before the reduction day (the reduction happened on the
   day the product launched): the lowest effective price before the step.
   Label `since_first_record`.
3. No price before the step: `null`.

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
| S5 | Offering shorter than the window | lowest price since the first record, `since_first_record` |
| S6 | Reduction on launch day | lowest price before the step, `since_first_record` |
| S7 | Two rows of the reduced amount one millisecond apart | one step; neither is the reference |
| S8 | Price list with a future `starts_at` | a future row; the price applies from its start |
| S9 | Price list reaches `ends_at` | the base price applies again; the sale price stays in the next window |
| S10 | Price list deleted or set to `draft` | its open rows end |
| S11 | Price list with a customer group rule | skipped |
| S12 | Price with `min_quantity` 2 | skipped |
| S13 | Two currencies | independent histories |
| S14 | Reduction on a daylight saving change day | the window still ends at local midnight |
| S15 | JPY and KWD amounts | compared at 0 and 3 decimals |
| S16 | Two concurrent syncs of one scope *(integration)* | one open row per key, no overlap |
| S17 | A missed event *(planned)* | the reconciliation job repairs the history |
| S18 | A future list row whose list goes away before it starts | the row is removed and never counts as a price |
| S19 | A future list moved to another start | the future row moves with it |
| S20 | A list whose `starts_at` is in the past | its row starts at the sync time |
| S21 | A price increase | the reference is still returned |
| S22 | A sale priced above the base price | customers pay the base price |
| S23 | An override priced above the base price | customers pay the override price |
| S24 | List prices change for one variant *(integration)* | only that variant's rows change |
| S25 | A variant removed through a product update *(integration)* | its open rows end |
| S26 | A draft product, a product outside the key's sales channels, an unknown id *(integration)* | left out of the store response |

## Invariants

Checked with property-based tests (fast-check):

- **N1**: a history key has at most one open row.
- **N2**: rows of one key never overlap and every row lasts a positive time.
- **N3**: a `full_window` reference equals the lowest effective price in the
  window. A price that starts on the reduction day never changes it.
- **N4**: after a sync, a key holds exactly the desired price from the sync
  time on.
- **N5**: rows that ended by the time of a sync never change.
