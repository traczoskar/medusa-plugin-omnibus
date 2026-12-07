[![medusa-plugin-omnibus: the lowest price from the 30 days before a reduction, for Medusa v2](https://raw.githubusercontent.com/traczoskar/medusa-plugin-omnibus/main/docs/banner.png)](https://www.npmjs.com/package/medusa-plugin-omnibus)

# medusa-plugin-omnibus

[![npm version](https://img.shields.io/npm/v/medusa-plugin-omnibus.svg)](https://www.npmjs.com/package/medusa-plugin-omnibus)
[![CI](https://github.com/traczoskar/medusa-plugin-omnibus/actions/workflows/ci.yml/badge.svg)](https://github.com/traczoskar/medusa-plugin-omnibus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Medusa](https://img.shields.io/badge/medusa-%3E%3D2.23-7c3aed.svg)](https://medusajs.com)
[![Node](https://img.shields.io/badge/node-%3E%3D22.22-339933.svg)](https://nodejs.org)

Show the lowest price from the 30 days before a reduction next to every
reduced price, as the EU Omnibus Directive requires. The plugin records
each price change in your [Medusa v2](https://medusajs.com) store and
returns that reference price through one store route.

**At a glance**

- **You get:** the reference price of each variant, labelled
  `full_window` or `partial_window`, and the reduction computed from it.
  Automatic promotions and public codes can count too (opt-in).
- **Your storefront calls:** `GET /store/omnibus/prices`.
- **In the admin:** the price history of each product and a report of
  sales whose crossed-out price is above the reference. See
  [Admin](#admin).
- **Setup:** install the package, add it to `plugins`, run
  `npx medusa db:migrate`. See [Installation](#installation).
- **Your prices:** read only. The plugin never writes to the Pricing module.

> [!WARNING]
> **Not tested in production yet.** The plugin is covered by unit,
> property-based and integration tests, but it has not run in a live store
> so far. You use it at your own risk. Check the reference prices it returns
> against your own records before you rely on them.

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
- [Promotions](#promotions)
- [Admin](#admin)
- [How the reference price is computed](#how-the-reference-price-is-computed)
- [Legal background](#legal-background)
- [Recording prices yourself](#recording-prices-yourself)
- [Events](#events)
- [Repairing the history](#repairing-the-history)
- [Module API](#module-api)
- [Concurrency and deployment](#concurrency-and-deployment)
- [Limitations](#limitations)
- [FAQ](#faq)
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
- Records the current prices on installation and repairs the history every
  day, at a time you can set, so a missed event or a price written outside Medusa's workflows does
  not leave it behind for long.
- Skips prices that are not public: price lists with rules (customer
  groups, sales channels), prices with rules other than a region, and
  quantity tiers.
- Optionally records automatic promotions and the public codes you list
  from the Promotions module, so the price includes them like in a cart.
  A code can also be marked public in the admin, without a deploy. See
  [Promotions](#promotions).
- Leaves out products you choose, by a product tag or as gift cards. See
  [Excluding products](#excluding-products).
- Emits `omnibus.prices.updated` when the history of products changes, so
  you can refresh a cached storefront. See [Events](#events).
- Returns the reduction computed from the reference (`discount_percent`,
  `savings_amount`), never from a crossed-out regular price.
- Shows the price history, the reference and the sale status of every
  variant on the product page of the admin.
- Reports every sale whose regular price, the one storefronts usually cross
  out, is above the reference, so a discount shown against it would
  overstate the reduction.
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

3. Create the history table and record the current prices:

   ```bash
   npx medusa db:migrate
   ```

   The first run after installation also records the current price of
   every variant and price list (a migration script), so the history starts
   today and not at the next price change. With a large catalog this takes
   a while. Batches that fail are logged and recorded by the next
   [full sync](#repairing-the-history).

   In a new project whose own migration scripts create the products (the
   `create-medusa-app` starter seeds its demo store this way), the
   plugin's script can run before the seed. Subscribers do not run during
   `db:migrate`, so those prices are not recorded yet. Call
   `POST /admin/omnibus/reconcile` once after the seed, or wait for the
   daily full sync.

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
| `reconcile` | `boolean` | `true` | Run the daily [full sync](#repairing-the-history). |
| `reconcileSchedule` | `string` | `"30 2 * * *"` | When the full sync runs: a cron expression in the server's time zone. |
| `admin` | `boolean` | `true` | Show the plugin's views in the admin. See [Admin](#admin). |
| `promotions` | `boolean` | `false` | Record promotions of the Promotions module. See [Promotions](#promotions). |
| `promotionCodes` | `string[] \| "targeted"` | `[]` | Codes whose promotions count as public. `"targeted"` counts every code promotion that targets products. A code can also be [marked in the admin](#marking-a-public-code-in-the-admin). |
| `excludeProductTags` | `string[]` | `[]` | Values of product tags whose products the plugin leaves out. See [Excluding products](#excluding-products). |
| `excludeGiftCards` | `boolean` | `false` | Leave out gift card products. |

Every option in one place:

```ts
{
  resolve: "medusa-plugin-omnibus",
  options: {
    timeZone: "Europe/Berlin",       // required
    currencies: ["eur", "pln"],      // default: the store's currencies
    windowDays: 30,                  // 30 to 365
    priceListTypes: ["sale", "override"],
    maxConcurrentSyncs: 2,           // with the Postgres locking provider
    reconcile: true,                 // the daily full sync
    reconcileSchedule: "30 2 * * *", // when it runs, in the server's time zone
    admin: true,                     // the product section and the report
    promotions: true,                // record promotions (default: false)
    promotionCodes: ["WINTER10"],    // or "targeted"
    excludeProductTags: ["no-omnibus"],
    excludeGiftCards: true,
  },
}
```

### Excluding products

Some products are not goods with a price reduction to show: gift cards,
services, products sold only to businesses. Leave them out by a product tag
or as gift cards:

```ts
options: {
  timeZone: "Europe/Berlin",
  excludeProductTags: ["no-omnibus"],
  excludeGiftCards: true,
}
```

An excluded product gets no new price or promotion history, its open rows
end on the next sync of the product (adding the tag in the admin is one),
the store route leaves its variants out as if they did not exist, and the
product widget says it is left out. Removing the tag records the current
prices, sale prices and promotions again from that moment. Renaming or deleting a tag emits no product
event, so the next full sync applies it.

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
      "reference": { "amount": 100, "label": "full_window" },
      "catalog_amount": 80,
      "promotions": [],
      "is_reduction": true,
      "discount_percent": 20,
      "savings_amount": 20
    }
  }
}
```

| Field | Description |
|---|---|
| `current_amount` | The unit price in effect now, from the history, with recorded promotions. |
| `as_of` | Start of the step that set the current price, or the `as_of` you asked for. |
| `reference.amount` | The lowest price customers paid before that step (see below). |
| `reference.label` | `full_window` or `partial_window` (see below). |
| `reference` | `null` when no price applied before the step. |
| `catalog_amount` | The unit price in effect now without promotions: what your price lists set. |
| `promotions` | Recorded promotions in `current_amount`, in the order Medusa applies them: `{ promotion_id, type, value, from, to }`. Empty unless `promotions` is on. |
| `is_reduction` | `current_amount` is below `reference.amount` at the currency's precision. |
| `discount_percent` | The percentage off `reference.amount`, rounded down. `null` when it is not a reduction. |
| `savings_amount` | The amount off `reference.amount`. `null` when it is not a reduction. |

Compute any "-20%" badge from `discount_percent`, not from a crossed-out
regular price: the Court of Justice of the EU held in C-330/23 (Aldi Sued,
2024) that an announced percentage must refer to the prior price.
`is_reduction` only compares two amounts; it does not know how long ago
the price dropped. Whether you still announce a reduction is your call.

Only variants of published products in the key's sales channels are
returned, without the products the options [exclude](#excluding-products).
Other ids are left out.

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

### Example: a React component

A component for a Next.js storefront, such as the Medusa starter. Fetch
the prices on the server, next to the product, and pass one variant's entry
in:

```tsx
type OmnibusPrice = {
  current_amount: number | null
  as_of: string | null
  reference: { amount: number; label: "full_window" | "partial_window" } | null
  is_reduction: boolean
  discount_percent: number | null
}

export function OmnibusNote({
  omnibus,
  currencyCode,
  isShownAsReduced,
}: {
  omnibus: OmnibusPrice | undefined
  currencyCode: string
  isShownAsReduced: boolean
}) {
  if (!isShownAsReduced || !omnibus?.reference) return null
  const amount = new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: currencyCode.toUpperCase(),
  }).format(omnibus.reference.amount)
  return (
    <p className="text-small-regular">
      {omnibus.is_reduction && `-${omnibus.discount_percent}% `}
      Lowest price in the 30 days before the reduction: {amount}
    </p>
  )
}
```

Medusa v2 stores amounts in the main unit (`100` is 100.00 EUR), so they
format as they are. Write the wording your country's rules and your shop's
language call for.

## Promotions

Off by default. With `promotions: true`, the plugin also records the
promotions of Medusa's Promotions module that lower the price of a product
for every customer, and applies them on top of the catalog price, like a
cart does. In the EU, an automatic promotion or a code anyone can use is a
price reduction like a sale price, so it counts for the 30-day reference.

```ts
{
  resolve: "medusa-plugin-omnibus",
  options: {
    timeZone: "Europe/Berlin",
    promotions: true,
    // Codes you publish (in a banner, a newsletter, on the product page).
    promotionCodes: ["WINTER10"],
  },
}
```

What counts:

- active automatic promotions;
- active promotions whose code is in `promotionCodes`, or whose metadata
  marks them public (see below). With
  `promotionCodes: "targeted"`, every code promotion that targets products
  counts, which is how some regulators read codes shown next to products.
  That includes codes you send to a few customers only: use it only when
  every such code is public, and list the codes otherwise;
- percentage discounts on products or on the whole order, and fixed amounts
  per unit (`allocation: each`) in the currency of the prices;
- target rules on products, categories, collections, types and tags, with
  the operators `eq`, `in` and `ne`, evaluated like Medusa does. A product
  that is not discountable never gets a promotion.

### Marking a public code in the admin

To count a new public code without a change to `medusa-config` and a
deploy, open the promotion in the admin, edit its metadata and add the key
`omnibus_public` with the value `true`. The plugin records it like a listed
code from that moment, and stops when you remove the key or set it to
`false`. Through the API, send `metadata: { omnibus_public: true }`.

What is left out, because the discount depends on the cart or the customer:

| Reason | Promotion |
|---|---|
| `code` | A code that `promotionCodes` does not list and its metadata does not mark public (`omnibus_public`). |
| `cart_rules` | Rules on the customer group, region, country, sales channel or cart totals. |
| `customer_budget` | A campaign budget per customer, which Medusa skips in a guest cart. |
| `buyget` | Buy X get Y. |
| `shipping` | A discount on shipping. |
| `fixed_across` | A fixed amount spread across the cart (`allocation: across`). |
| `once` | A discount applied once per cart. |
| `target_rules` | A target rule the plugin cannot evaluate, such as a numeric operator. |
| `fixed_tax` | A fixed amount whose tax setting differs from the prices of its currency. |
| `used_up` | Its limit or its campaign's budget is used up. |

How it is recorded:

- A promotion row runs from its campaign's `starts_at` to its `ends_at`,
  but never starts before the sync that records it: nobody paid the price
  before the promotion existed.
- Several promotions stack in Medusa's order: the higher value first, each
  taking from what the previous ones left. The result is rounded once to
  the currency's minor unit.
- Promotions follow events: a promotion or campaign created, changed or
  deleted, and products whose categories, collection, type or tags change.
  Medusa emits no event when a campaign starts or ends; the dates are in
  the rows already.
- A promotion's limit or its campaign's budget is used up by an order,
  without a promotion event. On `order.placed` the plugin ends the rows of
  the promotions of that order that are used up, and the daily full sync
  catches any it missed.
- Turning `promotions` off stops reading the rows, and the next full sync
  ends the open ones, so the history shows when the promotions stopped
  counting. Turning it on again records the current promotions at the next
  event or full sync. Call `POST /admin/omnibus/reconcile` after you change
  the option to do it at once.

The admin's Omnibus page lists every active promotion that may count, with
its status and the reason it is left out, also while `promotions` is off,
so you can check before you turn it on. It warns when promotions would
count but the option is off.

## Admin

The plugin adds two things to the Medusa admin. Both read the recorded
history of the prices of the whole currency; region prices are left out.

**Omnibus prices on the product page.** A section below the product
details lists each variant per currency:

- the price now and the regular price (the override or base price, which
  Medusa returns as `original_amount`);
- the lowest price of the window, marked when the history is shorter than
  the window;
- the status: regular price, on sale, or "Check reduction" when the regular
  price is above the reference;
- a **History** drawer with the price steps since the start of the window
  of the current price.

For a product that `excludeProductTags` or `excludeGiftCards` leaves out,
the section says so instead.

![Omnibus prices on the product page](https://raw.githubusercontent.com/traczoskar/medusa-plugin-omnibus/main/docs/admin-product-prices.png)

**Omnibus report.** A page in the admin sidebar lists every variant on sale
now (through a sale price list or a recorded promotion) whose regular price
is above the reference, with the amount the
crossed-out price overstates the reduction by. It happens when a price went
up shortly before a sale, or when a sale is resumed within the window of an
earlier one. Show the reference price next to the sale, or compute the
discount from it instead of from the regular price. The page can also start
a [full sync](#repairing-the-history).

![Omnibus report in the admin](https://raw.githubusercontent.com/traczoskar/medusa-plugin-omnibus/main/docs/admin-report.png)

Both use admin routes you can call yourself:

| Route | Returns |
|---|---|
| `GET /admin/omnibus/products/:id` | `{ product_id, excluded, window_days, variants: [{ id, title, sku, prices }] }`. `excluded` is true when the options leave the product out; its variants then have no prices. Each price has `currency_code`, `current_amount`, `regular_amount`, `reference`, `as_of`, `on_sale`, `issue` and `steps`. |
| `GET /admin/omnibus/report?currency_code=` | `{ checked, issues }`: how many reduced prices were checked, and those whose regular price is above the reference. `currency_code` is optional. |
| `GET /admin/omnibus/promotions` | `{ enabled, promotion_codes, promotions }`: each active promotion that may count, with `recorded` and the `skip` reason (see [Promotions](#promotions)). |

`issue` is `"regular_above_reference"` or null. The report reads each
variant on sale in batches of 200, and only as much history as its window
needs.

To hide the views, set `admin: false`. The section on the product page
disappears and the report page says the views are turned off; the
"Omnibus" link stays in the sidebar, because Medusa adds admin pages when
it builds the admin, before it reads plugin options. Both routes above then
answer `404`. The store route and the price history are not affected.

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

## Legal background

Article 6a of Directive 98/6/EC on consumer protection in the indication of
prices, added by Directive (EU) 2019/2161 (the "Omnibus" directive),
applies in the EU since 28 May 2022:

- Any announcement of a price reduction must show the prior price: the
  lowest price the trader applied during a period of at least 30 days
  before the reduction.
- Member States may set different rules for goods that perish or expire
  quickly, and a shorter period for goods on the market for less than 30
  days.
- For a reduction that grows step by step without a break, Member States
  may allow the prior price to be the price before the first step.

The European Commission explains the article in its guidance
(2021/C 526/02). National laws transpose it, and their rules and the
regulators' readings differ.

What the plugin does:

- It applies the 30-day rule to each reduction step: every step cites the
  lowest price of its own window (see [How the reference price is
  computed](#how-the-reference-price-is-computed)). It does not offer the
  "price before the first step" option yet.
- `windowDays` sets a longer window where a country asks for one.
- It has no special rules for perishable goods.
- The `partial_window` label tells you when the history is shorter than
  the window, so you can apply the rule for new products where you sell.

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

For promotions changed outside Medusa's workflows, run
`recordPromotionHistoryWorkflow` with `promotion_ids`, `campaign_ids` or
`product_ids`.

## Events

After a sync changes the history of some products, the plugin emits
`omnibus.prices.updated` with `{ product_ids }`. Use it to refresh what you
cache: a storefront page, a search index, a product feed.

```ts
// src/subscribers/omnibus-prices-updated.ts
import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { OmnibusEvents, type OmnibusPricesUpdatedData } from "medusa-plugin-omnibus/modules/omnibus"

export default async function handler({ event }: SubscriberArgs<OmnibusPricesUpdatedData>) {
  // For example, revalidate the storefront pages of these products.
  await fetch(`${process.env.STOREFRONT_URL}/api/revalidate`, {
    method: "POST",
    body: JSON.stringify({ product_ids: event.data.product_ids }),
  })
}

export const config: SubscriberConfig = { event: OmnibusEvents.PRICES_UPDATED }
```

The event comes when the history is written, not when a planned change
takes effect: a sale price list or a campaign that starts tomorrow emits it
today. A sync that changes nothing emits nothing. One message names at most
500 products, so a large sync emits several, and one product change can
emit two (its prices and its promotions sync apart). If the event bus
fails, the plugin logs a warning and keeps the written history.

## Repairing the history

A full sync records the current price of every variant and price list
again, in batches, and ends the history of variants and price lists that
were deleted without an event. A price that did not change is not recorded
twice, so it is safe to run at any time. It runs:

- once, on the first `npx medusa db:migrate` after installation;
- every day at 02:30 in the server's time zone, or on the cron expression
  of `reconcileSchedule` (for example `"0 4 * * *"`, or `"0 */6 * * *"` for
  every 6 hours), unless `reconcile` is `false`. Medusa Cloud servers run
  in UTC. Like every Medusa scheduled job, it runs in a worker or shared
  instance;
- when an admin calls `POST /admin/omnibus/reconcile`. The route starts the
  sync of prices and then of promotions in the background and answers
  `202` with `{ "status": "started" }`, or `{ "status": "already_running" }`
  when one already runs in that process.

Variants sync in batches of 200, price lists one at a time and promotions
in batches of 20. A promotion reads only the products its target rules
can select: those of its products, categories, collections, types or tags,
and every product only when it targets the whole catalog. A batch that
fails is logged and the rest go on. If the ids cannot be read at all
(the database is down), the sync stops and logs the error. In the
migration script that error fails `db:migrate`, and the script runs again
on the next `db:migrate`.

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
| `listCurrencyCodes(variant_ids)` | Currencies with a recorded price of the whole currency for any of the variants. |
| `listSaleVariantIds(currency_code?)` | Variants with a sale price of the whole currency in effect now, per currency. |
| `listRecordedVariantIds(product_ids)` | Variants of those products with a price in effect now or later. |
| `listOpenHistoryIds()` | `{ variant_ids, price_list_ids }` with a price in effect now or later. |
| `getOptions()` | The options with defaults applied. |
| `listPromotionHistory({ product_ids, since? })` | Recorded promotion rows per product, oldest first. |
| `listOpenPromotionIds(product_ids?)` | Promotions with a row in effect now or later. |
| `listPromotedProductIds(currency_code?)` | Products with a promotion row in effect now. |
| `listPromotionIdsOfCampaigns(campaign_ids)` | Promotions with any row recorded in those campaigns. |
| `syncHistory(scopes, desired)` | The writer behind the workflow. Returns the counts of dropped, ended, extended and created rows and the `product_ids` it changed. The caller must hold the scopes' locks while it reads `desired` and calls it. Use `recordPriceHistoryWorkflow` instead. |
| `syncPromotionHistory(scopes, desired)` | The same for promotion rows. Use `recordPromotionHistoryWorkflow` instead. |

The same entry point exports `OmnibusEvents` and the type
`OmnibusPricesUpdatedData` for [the event](#events).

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
- A sync waits up to 60 seconds for another sync of the same variant or
  price list. A price list with many thousands of prices can hold its lock
  for a while when it syncs as a whole; a sync that times out is logged and
  the next full sync repairs it.
- The write also takes a Postgres advisory lock per variant and price list,
  so concurrent writes never break the history, even without a shared
  provider. Only the order of concurrent syncs is then not guaranteed.

A sync that fails (a lock timeout, a database error) is logged and not
retried by the plugin. The next sync of the same variant or price list, or
the next full sync, repairs the history. To repair it at once, call
`POST /admin/omnibus/reconcile`.

## Limitations

- Not tested in production yet (see the warning at the top).
- A missed event leaves the history behind until the next sync of that
  variant or price list, or the next full sync (daily by default). The
  history then records the change at the time of that sync, not when the
  price really changed.
- Prices for customer groups, sales channels and quantity tiers are not
  recorded, because they are not public prices.
- Keep one tax-inclusive setting for a region and its currency: like Medusa
  when it picks a price, the plugin compares stored amounts as they are.
- A price list sync that runs at the same time as the deletion or the
  exclusion of one of its variants can leave that variant with one open
  list row until the list syncs again or the next full sync.
- Prices from before the installation are unknown to the plugin.
- Promotions for a region, a sales channel or a customer group are not
  recorded yet. They may come in a later version.
- A promotion the plugin leaves out still takes part in Medusa's stacking
  in a real cart. When a cart also gets such a promotion with a higher
  value, the recorded promotions after it take from a smaller remainder,
  so that customer pays less than `current_amount`.

## FAQ

**Why is a reference returned when the price did not go down?**
The plugin cannot know when you announce a reduction. It gives the
reference for the current price step, and your storefront shows it next to
any price it presents as reduced.

**What should I show for `partial_window`?**
The amount is still the lowest price the history knows for that period.
Most shops show it as usual. Check your national rules for products on the
market for less than the window.

**What happens to prices from before the installation?**
The plugin does not know them. History starts on the first
`npx medusa db:migrate` after installation, and references are
`partial_window` until it covers a whole window.

**I paused a sale and resumed it. Why is the reference now the sale price?**
The sale price is a price customers paid within the window, so it counts
like any other. If you resume the same sale within 30 days, the reference
equals the sale price, and the price is no longer a reduction against it.
Keep a sale running instead of pausing it, or wait until the earlier sale
leaves the window.

**Are customer group, sales channel and quantity prices recorded?**
No. They are not prices every customer sees, so they do not count.

**I changed prices with a script that calls the Pricing module. What now?**
Run `recordPriceHistoryWorkflow` for what you changed, or wait for the
daily full sync. See [Recording prices yourself](#recording-prices-yourself).

**How do I keep a cached storefront up to date?**
Subscribe to `omnibus.prices.updated` and revalidate the pages of the
products it names. A sale or a campaign that starts later emits it when it
is saved, so also cache a page no longer than until the next planned
change. See [Events](#events).

**How do I leave gift cards or services out?**
Set `excludeGiftCards: true`, and tag the other products with a tag listed
in `excludeProductTags`. See [Excluding products](#excluding-products).

**Can marketing make a new code public without a developer?**
Yes. In the admin, add `omnibus_public` with the value `true` to the
promotion's metadata. See [Marking a public code in the
admin](#marking-a-public-code-in-the-admin).

**Does it work with several Medusa processes?**
Yes, with a shared locking provider. See [Concurrency and
deployment](#concurrency-and-deployment).

**Can I remove the plugin?**
Remove it from `medusa-config.ts`. The `omnibus_price_entry` and
`omnibus_promotion_entry` tables stay in your database until you drop them.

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
# install the packed plugin into a fresh Medusa app and check it runs
SMOKE_DATABASE_URL=postgres://postgres:postgres@localhost:5433/omnibus_smoke scripts/smoke-test.sh 2.23.0
```

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](./CONTRIBUTING.md)
for the setup and the checks, and [SPEC.md](./SPEC.md) before changing any
rule: every rule needs a scenario and a test.

Report security issues privately, as described in [SECURITY.md](./SECURITY.md).
Changes between versions are listed in [CHANGELOG.md](./CHANGELOG.md).

## License

[MIT](./LICENSE)
