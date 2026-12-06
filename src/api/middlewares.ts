import { defineMiddlewares, validateAndTransformQuery } from "@medusajs/framework/http"

import { StoreOmnibusPricesQuery } from "./store/omnibus/prices/validators"

export default defineMiddlewares({
  routes: [
    {
      matcher: "/store/omnibus/prices",
      methods: ["GET"],
      middlewares: [validateAndTransformQuery(StoreOmnibusPricesQuery, {})],
    },
  ],
})
