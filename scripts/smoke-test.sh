#!/usr/bin/env bash
# Installs the packed plugin into a fresh Medusa app, migrates the database,
# starts the server and checks the plugin's routes and its first full sync.
#
# Usage: scripts/smoke-test.sh <medusa-version>
# Needs: a built plugin (`yarn build`), Postgres, and SMOKE_DATABASE_URL
# naming a database the script may drop and create, for example
# postgres://postgres:postgres@localhost:5433/omnibus_smoke
set -euo pipefail

MEDUSA_VERSION="${1:?medusa version, for example 2.23.0}"
DATABASE_URL="${SMOKE_DATABASE_URL:?set SMOKE_DATABASE_URL}"
PORT="${SMOKE_PORT:-9123}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  echo "smoke test failed: $1" >&2
  if [ -f "$WORK/server.log" ]; then tail -n 80 "$WORK/server.log" >&2; fi
  exit 1
}

TARBALL="$(cd "$ROOT" && npm pack --silent --pack-destination "$WORK" | tail -n 1)"
echo "packed $TARBALL, installing into a Medusa $MEDUSA_VERSION app"

cd "$WORK"
cat > package.json <<JSON
{
  "name": "omnibus-smoke",
  "private": true,
  "version": "0.0.0",
  "dependencies": {
    "@medusajs/cli": "$MEDUSA_VERSION",
    "@medusajs/framework": "$MEDUSA_VERSION",
    "@medusajs/medusa": "$MEDUSA_VERSION",
    "medusa-plugin-omnibus": "file:./$TARBALL"
  }
}
JSON
cat > medusa-config.js <<'JS'
const { defineConfig } = require("@medusajs/framework/utils")

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      jwtSecret: "smoke",
      cookieSecret: "smoke",
      storeCors: "*",
      adminCors: "*",
      authCors: "*",
    },
  },
  admin: { disable: true },
  plugins: [
    {
      resolve: "medusa-plugin-omnibus",
      options: { timeZone: "Europe/Berlin", currencies: ["eur"] },
    },
  ],
})
JS
npm install --no-audit --no-fund --loglevel=error

export DATABASE_URL
DB_PATH="${DATABASE_URL%%\?*}"
DB_NAME="${DB_PATH##*/}"
ADMIN_URL="${DB_PATH%/*}/postgres"
node -e '
  const { Client } = require("pg")
  const client = new Client({ connectionString: process.argv[1] })
  const name = process.argv[2]
  client.connect()
    .then(() => client.query(`DROP DATABASE IF EXISTS "${name}"`))
    .then(() => client.query(`CREATE DATABASE "${name}"`))
    .then(() => client.end())
    .catch((error) => { console.error(error); process.exit(1) })
' "$ADMIN_URL" "$DB_NAME"

./node_modules/.bin/medusa db:migrate > migrate.log 2>&1 || { cat migrate.log; fail "db:migrate"; }
grep -q "medusa-plugin-omnibus-record-current-prices" migrate.log \
  || { cat migrate.log; fail "the plugin's migration script did not run"; }
grep -q "medusa-plugin-omnibus: full sync finished" migrate.log \
  || { cat migrate.log; fail "the first full sync did not finish"; }

# Started without npx, so SERVER_PID is the server itself and cleanup stops it.
PORT="$PORT" ./node_modules/.bin/medusa start > server.log 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 90); do
  if curl -fs "http://localhost:$PORT/health" > /dev/null; then break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then fail "the server exited"; fi
  sleep 2
done
curl -fs "http://localhost:$PORT/health" > /dev/null || fail "the server did not start"

status() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
# Without a publishable key the store route answers 400, not 404.
[ "$(status "http://localhost:$PORT/store/omnibus/prices?variant_ids=a&currency_code=eur")" = "400" ] \
  || fail "GET /store/omnibus/prices is not served"
# Without a session the admin route answers 401, not 404.
[ "$(status -X POST "http://localhost:$PORT/admin/omnibus/reconcile")" = "401" ] \
  || fail "POST /admin/omnibus/reconcile is not served"

echo "smoke test passed with Medusa $MEDUSA_VERSION"
