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
  price lists, per variant and currency, as time intervals.
- Computes the reference price for a reduction step:
  - `30d`: the lowest price in the 30 full calendar days before the day the
    reduction started;
  - `since_launch`: the product has been on offer for less than 30 days, so
    the reference covers the whole time since it was introduced.
- Uses calendar days in your store's time zone, compares amounts at the
  precision of each currency (JPY, KWD), and ignores prices for customer
  groups, sales channels and quantity tiers.
- Never writes to the Pricing module. It only reads your prices.

The exact rules, scenarios and invariants are in [SPEC.md](./SPEC.md).

## Requirements

- Medusa `>= 2.23.0`
- Node.js `>= 22.22.0`
- PostgreSQL

## Options (planned)

```ts
// medusa-config.ts
plugins: [
  {
    resolve: "medusa-plugin-omnibus",
    options: {
      currencies: ["eur", "pln"], // default: the supported currencies of your store
      timeZone: "Europe/Warsaw", // calendar used for the 30-day window
      windowDays: 30, // at least 30
      priceListTypes: ["sale", "override"],
      excludedRuleAttributes: ["customer_group_id", "sales_channel_id"],
      reconcile: true, // daily job that repairs missed events
    },
  },
]
```

## Development

```bash
yarn install
docker compose up -d   # Postgres on port 5433 for integration tests
yarn test:unit
yarn typecheck
yarn lint
yarn build
```

## License

[MIT](./LICENSE)
