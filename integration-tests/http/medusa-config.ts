import path from "path"

import { defineConfig } from "@medusajs/framework/utils"

// Loads the built plugin from the repository root. Run `yarn build` first.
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
  plugins: [
    {
      resolve: path.resolve(__dirname, "../.."),
      options: { currencies: ["eur"], timeZone: "Europe/Warsaw" },
    },
  ],
})
