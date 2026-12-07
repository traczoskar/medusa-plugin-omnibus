import { z } from "@medusajs/framework/zod"

export const AdminOmnibusReportQuery = z.object({
  currency_code: z
    .string()
    .regex(/^[a-zA-Z]{3}$/, "Use an ISO 4217 currency code")
    .transform((code) => code.toLowerCase())
    .optional(),
})

export type AdminOmnibusReportQueryType = z.infer<typeof AdminOmnibusReportQuery>
