import path from "path"

import { defineConfig } from "@medusajs/framework/utils"

// Loads the built plugin from the repository root. Run `yarn build` first.
// Uses the Postgres locking provider, which holds a database connection per
// lock, so the burst test checks the plugin's `maxConcurrentSyncs` with it.
module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      jwtSecret: "integration-tests",
      cookieSecret: "integration-tests",
      storeCors: "*",
      adminCors: "*",
      authCors: "*",
    },
  },
  admin: { disable: true },
  modules: [
    {
      resolve: "@medusajs/medusa/locking",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/locking-postgres",
            id: "locking-postgres",
            is_default: true,
          },
        ],
      },
    },
  ],
  plugins: [
    {
      resolve: path.resolve(__dirname, "../.."),
      options: {
        currencies: ["eur"],
        timeZone: "Europe/Warsaw",
        maxConcurrentSyncs: 2,
        reconcileSchedule: "15 3 * * *",
        promotions: true,
        promotionCodes: ["PUBLIC10"],
        excludeProductTags: ["no-omnibus"],
        excludeGiftCards: true,
      },
    },
  ],
})
