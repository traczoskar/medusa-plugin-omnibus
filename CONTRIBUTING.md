# Contributing

Thanks for helping. Bug reports, fixes and documentation improvements are
all welcome.

## Before you start

- Open an issue first for anything bigger than a small fix, so we can agree
  on the approach.
- Read [SPEC.md](./SPEC.md). It defines every rule the plugin follows. A
  change to a rule needs a new or updated scenario there and a test.
- Read [AGENTS.md](./AGENTS.md) for the project layout and the coding rules.
- Report security issues privately, as described in
  [SECURITY.md](./SECURITY.md).

## Setup

You need Node 22.22 or later (`.nvmrc` pins 24), Yarn 4 through Corepack
and Docker for Postgres.

```bash
corepack enable
yarn install
docker compose up -d     # Postgres 17 on localhost:5433
```

## Checks

Run these before you open a pull request. CI runs the same ones.

```bash
yarn typecheck
yarn lint
yarn test:unit
yarn test:module
yarn test:integration
# install the packed plugin into a fresh Medusa app and check it runs
SMOKE_DATABASE_URL=postgres://postgres:postgres@localhost:5433/omnibus_smoke scripts/smoke-test.sh 2.23.0
```

## Pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/) for
  commit messages and the pull request title, for example
  `fix: keep the reference price when a price list ends`.
- Keep a pull request focused on one change.
- Describe a change visible to users in [CHANGELOG.md](./CHANGELOG.md),
  under an `Unreleased` heading at the top.
- Use the ASCII hyphen-minus `-` in text, not typographic dashes.

By contributing, you agree that your contribution is licensed under the
[MIT License](./LICENSE).
