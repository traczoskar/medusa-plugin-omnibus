# medusa-plugin-omnibus

EU Omnibus Directive price history for [Medusa v2](https://medusajs.com).
Records every price change of every variant and serves the lowest price from
the 30 days before a reduction, ready to show next to a reduced price.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Medusa](https://img.shields.io/badge/medusa-%3E%3D2.23-7c3aed.svg)](https://medusajs.com)
[![Node](https://img.shields.io/badge/node-%3E%3D22.22-339933.svg)](https://nodejs.org)

> [!WARNING]
> **Not tested in production yet.** The plugin is covered by unit,
> property-based and integration tests, but it has not run in a live store
> so far. You use it at your own risk. Check the reference prices it returns
> against your own records before you rely on them.
>
> The package is not published to npm yet.

> [!NOTE]
> This plugin helps you meet a legal requirement, but it is not legal
> advice. You remain responsible for the prices you show. Check the rules of
> the countries you sell in.

## Contents

- [Why](#why)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Configuration](#configuration)
- [Showing the reference price](#showing-the-reference-price)
- [How the reference price is computed](#how-the-reference-price-is-computed)
- [Recording prices yourself](#recording-prices-yourself)
- [Module API](#module-api)
- [Concurrency and deployment](#concurrency-and-deployment)
- [Limitations](#limitations)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Why

When a shop announces a price reduction, Article 6a of Directive 98/6/EC
(added by Directive (EU) 2019/2161) requires it to show the lowest price it
applied during at least 30 days before the reduction. Medusa keeps only the
current prices, so that information is lost the moment a price changes.

This plugin keeps the history and computes the reference price for you.

## Features

- Records the base price and the prices of active `sale` and `override`
  price lists, per variant, currency and region, as time intervals.
- Follows Medusa's own price selection to know what customers actually
  paid at each moment: an override wins, a sale applies only when it is
  lower, and a region price comes before the price of the whole currency.
- Computes the reference price for any reduction, with a label that tells
  whether the history covers the whole window.
- Uses calendar days in your store's time zone, including days when clocks
  change, and compares amounts at the precision of each currency (JPY, KWD).
- Skips prices that are not public: price lists with rules (customer
  groups, sales channels), prices with rules other than a region, and
  quantity tiers.
- Never writes to the Pricing module. It only reads your prices.
- Ships TypeScript declarations.

The exact rules, scenarios and invariants are in [SPEC.md](./SPEC.md).

## Requirements

- Medusa `>= 2.23.0`
- Node.js `>= 22.22.0`
- PostgreSQL
- A shared locking provider (Redis or Postgres) when you run more than one
  Medusa process, see [Concurrency and deployment](#concurrency-and-deployment)

## Installation

1. Install the package:

   ```bash
   npm install medusa-plugin-omnibus
   ```

2. Add it to `medusa-config.ts`. `timeZone` is required:

   ```ts
   module.exports = defineConfig({
     // ...
     plugins: [
       {
         resolve: "medusa-plugin-omnibus",
         options: { timeZone: "Europe/Berlin" },
       },
     ],
   })
   ```

3. Create the history table:

   ```bash
   npx medusa db:migrate
   ```

4. Record the current prices once. The plugin records a price when Medusa
   emits an event for it, so without this step a product has no history
   until its next price change. Add a script such as:

   ```ts
   // src/scripts/omnibus-record-prices.ts
   import type { ExecArgs } from "@medusajs/framework/types"
   import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
   import { recordPriceHistoryWorkflow } from "medusa-plugin-omnibus/workflows"

   export default async function recordPrices({ container }: ExecArgs) {
     const query = container.resolve(ContainerRegistrationKeys.QUERY)
     const { data: products } = await query.graph({ entity: "product", fields: ["id"] })
     const { data: lists } = await query.graph({ entity: "price_list", fields: ["id"] })
     await recordPriceHistoryWorkflow(container).run({
       input: {
         product_ids: products.map((product) => product.id),
         price_list_ids: lists.map((list) => list.id),
       },
     })
   }
   ```

   and run it:

   ```bash
   npx medusa exec ./src/scripts/omnibus-record-prices.ts
   ```

   With a large catalog, split the ids into batches of a few hundred.
   Running it again is safe: a price that did not change is not recorded
   twice.

The history starts on the day you install the plugin. For the first 30
days, references are labelled `partial_window`.

## Configuration

| Option | Type | Default | Description |
|---|---|---|---|
| `timeZone` | `string` | required | IANA time zone of your store, for example `Europe/Berlin`. The window is made of calendar days in this zone. |
| `currencies` | `string[]` | the supported currencies of your store | ISO 4217 codes to track. |
| `windowDays` | `number` | `30` | Days in the window, from 30 to 365. |
| `priceListTypes` | `("sale" \| "override")[]` | both | Price list types that count as public prices. |
| `maxConcurrentSyncs` | `number` | no limit | Syncs that may wait for or hold locks at once in one process. Set it to `2` with the Postgres locking provider. |

## Showing the reference price

`GET /store/omnibus/prices`

| Query parameter | Required | Description |
|---|---|---|
| `variant_ids` | yes | Comma-separated variant ids, up to 100. |
| `currency_code` | yes | ISO 4217 code, for example `eur`. |
| `region_id` | no | The customer's region. Adds the prices that apply only there. Without it, only prices of the whole currency count. |
| `as_of` | no | ISO date of a reduction to evaluate instead of the current price step. |

Send your publishable API key in `x-publishable-api-key`. The key needs a
sales channel.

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

| Field | Description |
|---|---|
| `current_amount` | The unit price in effect now, from the history. |
| `as_of` | Start of the step that set the current price, or the `as_of` you asked for. |
| `reference.amount` | The lowest price customers paid before that step (see below). |
| `reference.label` | `full_window` or `partial_window` (see below). |
| `reference` | `null` when no price applied before the step. |

Only variants of published products in the key's sales channels are
returned. Other ids are left out.

On the storefront, show the reference whenever you present a price as
reduced:

```ts
const params = new URLSearchParams({
  variant_ids: variantIds.join(","),
  currency_code: "eur",
  region_id: regionId,
})
const response = await fetch(`${MEDUSA_URL}/store/omnibus/prices?${params}`, {
  headers: { "x-publishable-api-key": PUBLISHABLE_KEY },
})
const { prices } = await response.json()

const omnibus = prices[variantId]
if (isShownAsReduced && omnibus?.reference) {
  // For example: "Lowest price in the 30 days before the reduction: 100.00 EUR"
  render(omnibus.reference.amount)
}
```

The reference is returned even when the current price is not lower. Only
the storefront knows when it announces a reduction, so it decides when to
show it.

Amounts are the amounts stored in Medusa, with or without tax as your price
preferences say. Show the reference with the same tax treatment as the
current price.

## How the reference price is computed

The plugin builds the effective price over time: the price a customer paid
at each moment. For a reduction that starts at `as_of`:

- The **window** is the 30 full calendar days before the day of `as_of`, in
  your time zone.
- The **reference** is the lowest effective price from the start of the
  window until the reduction started. Prices earlier on the reduction day
  count too, so a second reduction on one day cites the price before it.
- The **label** is `full_window` when some price applied at every moment of
  the window, and `partial_window` otherwise: the product launched (or the
  plugin was installed) less than 30 days ago, the product was off sale for
  a while, or it came back on the day of the reduction.

Example: a product costs 100 for two months. On 10 March at 09:00 it drops
to 70, and at 15:00 to 60. At the 70 step the reference is 100. At the 60
step it is 70.

[SPEC.md](./SPEC.md) lists every rule and the scenarios the tests cover.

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

| Field | Description |
|---|---|
| `variant_ids` | Variants whose prices changed, or that were deleted. |
| `product_ids` | Products whose variants' prices changed, or that were deleted. |
| `price_list_ids` | Price lists that were created, changed or deleted. |
| `price_list_prices` | `[{ price_list_id, price_set_ids }]`: prices added to, changed in or removed from a price list. |

## Module API

Resolve the module to read the history in your own code:

```ts
import { OMNIBUS_MODULE, type OmnibusModuleService } from "medusa-plugin-omnibus/modules/omnibus"

const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
const history = await omnibus.listHistory({ variant_ids: ["variant_123"], currency_code: "eur" })
```

| Method | Description |
|---|---|
| `listHistory({ variant_ids, currency_code, region_id?, since? })` | Recorded rows per variant, oldest first. `region_id` adds the rows of that region; `since` keeps only rows that end at or after it, or never end. |
| `listRecordedVariantIds(product_ids)` | Variants of those products with a price in effect now or later. |
| `getOptions()` | The options with defaults applied. |
| `syncHistory(scopes, desired)` | The writer behind the workflow. The caller must hold the scopes' locks while it reads `desired` and calls it. Use `recordPriceHistoryWorkflow` instead. |

The module also has the CRUD methods Medusa generates for every module
(`createOmnibusPriceEntries` and so on). They skip the plugin's locks and
rules and can break the history. Do not use them.

Only `medusa-plugin-omnibus/workflows` and
`medusa-plugin-omnibus/modules/omnibus` are public. Everything else is
internal and may change in any release.

## Concurrency and deployment

Every sync holds Medusa's lock (the Locking module) on each variant and
price list it touches while it reads the current prices and writes, so the
last sync wins. No database transaction stays open while prices are read,
and the time a sync writes is the database clock, so every process agrees
on it.

- The default in-memory locking provider works within one process. With
  more than one Medusa process (a server and a worker), configure a shared
  provider. Prefer `@medusajs/medusa/locking-redis`.
- `@medusajs/medusa/locking-postgres` also works, but it holds a database
  connection for every sync that waits for or holds a lock. With it, set
  `maxConcurrentSyncs` (2 is a good value): each process then needs at most
  that many connections for locks on top of its usual load.
- The write also takes a Postgres advisory lock per variant and price list,
  so concurrent writes never break the history, even without a shared
  provider. Only the order of concurrent syncs is then not guaranteed.

A sync that fails (a lock timeout, a database error) is logged and not
retried by the plugin. The next sync of the same variant or price list
repairs the history. To repair it at once, run `recordPriceHistoryWorkflow`.

## Limitations

- Not tested in production yet (see the warning at the top).
- No reconciliation job yet: a missed event leaves the history behind until
  the next sync of that variant or price list.
- Prices for customer groups, sales channels and quantity tiers are not
  recorded, because they are not public prices.
- Keep one tax-inclusive setting for a region and its currency: like Medusa
  when it picks a price, the plugin compares stored amounts as they are.
- A price list sync that runs at the same time as the deletion of one of
  its variants can leave that variant with one open list row until the list
  syncs again.
- Prices from before the installation are unknown to the plugin.

## Development

```bash
yarn install
docker compose up -d     # Postgres 17 on localhost:5433
yarn test:unit           # pure logic, no database
yarn test:module         # module tests against Postgres
yarn test:integration    # HTTP tests against a Medusa instance
yarn typecheck
yarn lint
yarn build
```

## Contributing

Issues and pull requests are welcome. Read [AGENTS.md](./AGENTS.md) for the
project layout and rules, and [SPEC.md](./SPEC.md) before changing any
rule: every rule needs a scenario and a test.

## License

[MIT](./LICENSE)
