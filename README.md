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
  price lists without rules, per variant, currency and region, as time
  intervals.
- Computes the price customers actually paid at each moment, following
  Medusa's own price selection (an override wins; a sale applies only when
  it is below the base price).
- Computes the reference price for a reduction step: the lowest price
  customers paid in the 30 full calendar days before the day the reduction
  started, and earlier on that day (so a second reduction on one day cites
  the price before it). Its label:
  - `full_window`: a price applied throughout those 30 days;
  - `partial_window`: prices applied during only part of them (the product
    launched, or the plugin was installed, less than 30 days ago; the
    product was off sale for a while; or it came back on the day of the
    reduction).
- Uses calendar days in your store's time zone, compares amounts at the
  precision of each currency (JPY, KWD), and skips price lists with rules
  (customer groups, sales channels), prices with rules other than a region,
  and quantity tiers.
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
      maxConcurrentSyncs: 2, // default: no limit, see Concurrency
    },
  },
]
```

A sync that fails (a lock timeout, a database error) is logged and not
retried by the plugin. The next sync of the same variant or price list
repairs the history; to repair it at once, run `recordPriceHistoryWorkflow`
(see below).

## Store API

`GET /store/omnibus/prices?variant_ids=a,b&currency_code=eur&region_id=reg_123`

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
- `region_id` is optional. Pass the customer's region to include the prices
  that apply only there; as in Medusa, a region price comes before the
  price of the whole currency. Without it, only currency prices count.
- `as_of` is the start of the step that set the current price. Pass
  `as_of` in the query to evaluate a reduction announced from another date.
- `reference` is returned even when `current_amount` is not lower. Show it
  whenever you announce a reduction; `null` means no price applied before.
- Amounts are the amounts stored in Medusa, with or without tax as your
  price preferences say. Show `reference` with the same tax treatment as
  `current_amount`. Keep one tax-inclusive setting for a region and its
  currency: like Medusa when it picks a price, the plugin compares stored
  amounts as they are.

## Recording prices yourself

The plugin records prices when Medusa's workflows emit product, variant and
price list events. When you write prices another way (an import script that
calls the Pricing module, for example), run the workflow yourself:

```ts
import { recordPriceHistoryWorkflow } from "medusa-plugin-omnibus/workflows"

await recordPriceHistoryWorkflow(container).run({
  input: { product_ids: ["prod_123"] },
})
```

Every input field is optional; pass what changed:

- `variant_ids`: variants whose prices changed, or that were deleted.
- `product_ids`: products whose variants' prices changed, or that were
  deleted.
- `price_list_ids`: price lists that were created, changed or deleted.
- `price_list_prices`: `[{ price_list_id, price_set_ids }]`, prices added
  to, changed in or removed from a price list.

## Module API

Resolve the module as `omnibus` to read the history in your own code. The
package ships type declarations:

```ts
import { OMNIBUS_MODULE, type OmnibusModuleService } from "medusa-plugin-omnibus/modules/omnibus"

const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
```

- `listHistory({ variant_ids, currency_code, region_id?, since? })`:
  recorded rows per variant, oldest first. `region_id` adds the rows of
  that region; `since` keeps only rows that end at or after it, or never
  end.
- `listRecordedVariantIds(product_ids)`: variants of those products with a
  price in effect now or later.
- `getOptions()`: the options with defaults applied.
- `syncHistory(scopes, desired)`: the writer behind the workflow. The
  caller must hold the scopes' locks while it reads `desired` and calls it.
  Use `recordPriceHistoryWorkflow` instead.

The module also has the CRUD methods Medusa generates for every module
(`createOmnibusPriceEntries` and so on). They skip the plugin's locks and
rules and can break the history. Do not use them.

## Concurrency

Every sync holds Medusa's lock (the Locking module) on each variant and
price list it touches while it reads the current prices and writes, so the
last sync wins. No database transaction stays open while prices are read.
The time a sync writes is the database clock, so every process agrees on
it.

- The default in-memory locking provider works within one process. With
  more than one Medusa process (a server and a worker), configure a shared
  provider. Prefer `@medusajs/medusa/locking-redis`.
  `@medusajs/medusa/locking-postgres` also works, but it holds a database
  connection for every sync that waits for or holds a lock. With it, set
  `maxConcurrentSyncs` (2 is a good value): each process then needs at
  most that many connections for locks on top of its usual load.
- The write also takes a Postgres advisory lock per variant and price list,
  so concurrent writes never break the history, even without a shared
  provider. Only the order of concurrent syncs is then not guaranteed.
- A price list sync that runs at the same time as the deletion of one of
  its variants can leave that variant with one open list row until the list
  syncs again.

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
