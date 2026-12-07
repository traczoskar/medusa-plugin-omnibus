import { defineMiddlewares, validateAndTransformQuery } from "@medusajs/framework/http"

import { AdminOmnibusReportQuery } from "./admin/omnibus/report/validators"
import { StoreOmnibusPricesQuery } from "./store/omnibus/prices/validators"

export default defineMiddlewares({
  routes: [
    {
      matcher: "/admin/omnibus/report",
      methods: ["GET"],
      middlewares: [validateAndTransformQuery(AdminOmnibusReportQuery, {})],
    },
    {
      matcher: "/store/omnibus/prices",
      methods: ["GET"],
      middlewares: [validateAndTransformQuery(StoreOmnibusPricesQuery, {})],
    },
  ],
})
