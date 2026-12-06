# Behaviour specification

This document defines what the plugin records and what it returns. Every
scenario below has a test. Scenarios marked *(integration)* run against
Postgres and a Medusa instance; the rest are unit tests in `unit-tests/`.

## Legal basis

- Article 6a of Directive 98/6/EC, added by Directive (EU) 2019/2161.
- European Commission guidance on Article 6a (2021/C 526/02).

The prior price of a reduction is the lowest price applied during a period
of not less than 30 days before the reduction. When a product has been on
offer for a shorter time, the reference covers that shorter period.

## Definitions

- **Unit price**: the price of one unit. Prices with `min_quantity` above 1
  (quantity tiers) are not unit prices.
- **History key**: variant, currency, source (`base` or `price_list`) and,
  for a price list, its id.
- **History row**: one amount of one key over a half-open interval
  `[valid_from, valid_to)`. `valid_to: null` means still in effect.
- **Reduction step**: the moment a new, lower price starts. Its start is
  `as_of`.
- **Window**: the `windowDays` (default 30) full calendar days before the
  day of `as_of`, in the configured time zone. The window ends at local
  midnight of the reduction day, so a price that starts on that day is never
  part of it.

## Sources

- The base price: a price outside any price list, without rules, for one
  unit, in a tracked currency.
- Price lists of a tracked type (`sale` and `override` by default) with
  status `active` and no rule on an excluded attribute
  (`customer_group_id` and `sales_channel_id` by default).
- When both apply at the same moment, the price list wins.

## Reference rules

1. Full history before the window: the lowest amount of every row that
   overlaps the window. Label `30d`.
2. History starts inside the window: the last known price before the
   reduction day. Label `since_launch`.
3. Nothing recorded before the reduction day (the reduction happened on the
   day the product launched): the lowest price since launch, excluding the
   reduced price itself. Label `since_launch`.
4. No history, or a reference equal to the current price at the currency's
   precision: no reference (`null`).

## Scenarios

| # | Given | Expected |
|---|---|---|
| S1 | No history | `null` |
| S2 | The price never changed | `null` |
| S3 | A drop after a stable price | lowest price in the window, `30d` |
| S4 | Steps 100, 90, 80 | at the 80 step the reference is 90 |
| S5 | Offering shorter than the window | last known price before the reduction day, `since_launch` |
| S6 | Reduction on launch day | lowest price since launch, `since_launch` |
| S7 | Two rows of the reduced amount one millisecond apart | neither is the reference |
| S8 | Price list with a future `starts_at` | a future row; the price applies from its start |
| S9 | Price list reaches `ends_at` | the base price applies again; the sale price stays in the next window |
| S10 | Price list deleted or set to `draft` | its open rows close |
| S11 | Price list with a `customer_group_id` rule | ignored |
| S12 | Price with `min_quantity` 2 | ignored |
| S13 | Two currencies | independent histories |
| S14 | Reduction on a daylight saving change day | the window still ends at local midnight |
| S15 | JPY and KWD amounts | compared at 0 and 3 decimals |
| S16 | Two concurrent writes for one variant *(integration)* | one open row per key |
| S17 | A missed event *(integration)* | the reconciliation job repairs the history |

## Invariants

Checked with property-based tests (fast-check):

- **N1**: a history key has at most one open row.
- **N2**: rows of one key never overlap and never end before they start.
- **N3**: a `30d` reference equals the lowest amount of every row that
  overlaps the window. A price that starts on the reduction day never
  changes it.
