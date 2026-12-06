# medusa-plugin-omnibus

EU Omnibus Directive price history for [Medusa v2](https://medusajs.com).

> **Status:** under development. Not published to npm yet.

When a shop announces a price reduction, Article 6a of Directive 98/6/EC
(added by Directive (EU) 2019/2161) requires it to show the lowest price
applied during the 30 days before the reduction. Medusa keeps only the
current prices, so that information is lost the moment a price changes.

This plugin records every unit-price change of every variant and serves the
reference price your storefront needs to show next to a reduced price.

## What it does

- Records the base price and the prices of active `sale` and `override`
  price lists without rules, per variant and currency, as time intervals.
- Computes the price customers actually paid at each moment, following
  Medusa's own price selection (an override wins; a sale applies only when
  it is below the base price).
- Computes the reference price for a reduction step:
  - `full_window`: the lowest price in the 30 full calendar days before the
    day the reduction started;
  - `since_first_record`: the history is shorter than 30 days (the product
    launched recently, or the plugin was installed recently), so the
    reference covers the recorded period.
- Uses calendar days in your store's time zone, compares amounts at the
  precision of each currency (JPY, KWD), and skips price lists with rules
  (customer groups, sales channels) and quantity tiers.
- Never writes to the Pricing module. It only reads your prices.

The exact rules, scenarios and invariants are in [SPEC.md](./SPEC.md).

## Requirements

- Medusa `>= 2.23.0`
- Node.js `>= 22.22.0`
- PostgreSQL

## Options

```ts
// medusa-config.ts
plugins: [
  {
    resolve: "medusa-plugin-omnibus",
    options: {
      timeZone: "Europe/Berlin", // required: calendar of the 30-day window
      currencies: ["eur"], // default: the supported currencies of your store
      windowDays: 30, // at least 30
      priceListTypes: ["sale", "override"],
    },
  },
]
```

`reconcile` (a daily job that repairs missed events) is accepted but the job
is not built yet.

## Store API

`GET /store/omnibus/prices?variant_ids=a,b&currency_code=eur`

Send your publishable API key in `x-publishable-api-key`. The key needs a
sales channel. Up to 100 variant ids per request.

```json
{
  "currency_code": "eur",
  "prices": {
    "variant_123": {
      "current_amount": 80,
      "as_of": "2026-03-15T09:00:00.000Z",
      "reference": { "amount": 100, "label": "full_window" }
    }
  }
}
```

- Only variants of published products in the key's sales channels are
  returned. Other ids are left out.
- `as_of` is the start of the step that set the current price. Pass
  `as_of` in the query to evaluate a reduction announced from another date.
- `reference` is returned even when `current_amount` is not lower. Show it
  whenever you announce a reduction; `null` means no price applied before.

## Module API

Resolve the module as `omnibus` to read the history in your own code:

- `listHistory({ variant_ids, currency_code })`: recorded rows per variant.
- `getOptions()`: the options with defaults applied.

The module also has the CRUD methods Medusa generates for every module
(`createOmnibusPriceEntries` and so on). They skip the plugin's locks and
rules and can break the history. Do not use them.

## Concurrency

Every sync takes a Postgres advisory lock for each variant and price list it
touches, then reads the current prices, so the last sync wins. A price list
sync that runs at the same time as the deletion of one of its variants can
leave that variant with one open list row until the list syncs again.

## Development

```bash
yarn install
docker compose up -d   # Postgres on port 5433 for integration tests
yarn test:unit
yarn test:module
yarn test:integration
yarn typecheck
yarn lint
yarn build
```

## License

[MIT](./LICENSE)
