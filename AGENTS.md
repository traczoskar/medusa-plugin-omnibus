# Contributor guide

Medusa v2 plugin that records unit-price history and serves the EU Omnibus
reference price. Behaviour is defined in `SPEC.md`; read it before changing
any rule.

## Commands

```bash
yarn install
docker compose up -d     # Postgres 17 on localhost:5433
yarn test:unit           # pure logic, no database
yarn test:module         # module tests against Postgres
yarn test:integration    # HTTP tests against a Medusa instance
yarn typecheck
yarn lint
yarn build               # medusa plugin:build into .medusa/server
# install the packed plugin into a fresh Medusa app and check it runs
SMOKE_DATABASE_URL=postgres://postgres:postgres@localhost:5433/omnibus_smoke scripts/smoke-test.sh 2.23.0
```

Node `>= 22.22.0`; `.nvmrc` pins 24 for development. Yarn 4.

## Layout

- `src/lib/`: pure functions, and the in-memory limiter. No imports from
  `@medusajs/*`, no I/O, no `new Date()` without an argument. Every
  function that needs the current time takes `now`.
- `src/modules/omnibus/`: the history table and its service.
- `src/utils/`: Medusa wiring shared by steps, routes, jobs and scripts,
  such as the full sync (`record-all-prices.ts`).
- `src/workflows/`, `src/subscribers/`, `src/api/`, `src/jobs/`,
  `src/migration-scripts/`: Medusa wiring. Job names and migration script
  file names start with `medusa-plugin-omnibus-`: Medusa keys them across
  every plugin.
- `unit-tests/`, `integration-tests/`: tests. Never put tests under
  `src/**/__tests__`: the plugin build would ship them in the npm package.

## Rules

- Never write to the Pricing module. The plugin only reads prices.
- Plugin options reach only the module. Everything else reads them with
  `container.resolve(OMNIBUS_MODULE).getOptions()`.
- Subscribe to workflow events only (`product.*`, `product-variant.*`,
  `price-list.*`). Pricing module events are internal and may change.
- A module service does not use Query. Cross-module reads happen in
  workflow steps, routes, subscribers, jobs and scripts.
- History writes go through `syncHistory` only. The workflow step holds
  Medusa's locks on every scope while it reads prices and calls it, and
  `syncHistory` takes the scopes' advisory locks in sorted order. Never hold
  a database transaction while reading prices.
- The package exports only `./workflows`, `./modules/*` and `./admin`,
  with type declarations. Everything else is internal and may change in
  any release.
- A new rule needs a scenario in `SPEC.md` and a test.
- A release bumps `version` in `package.json`, adds a `CHANGELOG.md`
  entry and pushes the tag `v<version>`. `.github/workflows/release.yml`
  publishes it to npm after a reviewer approves the `npm` environment.

## Style

- Conventional Commits for commit messages and PR titles.
- Use the ASCII hyphen-minus `-` in text. No typographic dashes.
- Keep changes small and focused.
