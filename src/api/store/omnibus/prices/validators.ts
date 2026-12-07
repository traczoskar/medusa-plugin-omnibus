import { z } from "@medusajs/framework/zod"

export const MAX_VARIANT_IDS = 100

const variantIds = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    [...new Set((Array.isArray(value) ? value : value.split(",")).map((id) => id.trim()))].filter(
      (id) => id.length > 0
    )
  )
  .refine((ids) => ids.length > 0, { message: "Pass at least one variant id" })
  .refine((ids) => ids.length <= MAX_VARIANT_IDS, {
    message: `Pass at most ${MAX_VARIANT_IDS} variant ids`,
  })

export const StoreOmnibusPricesQuery = z.object({
  variant_ids: variantIds,
  currency_code: z
    .string()
    .regex(/^[a-zA-Z]{3}$/, "Use an ISO 4217 currency code")
    .transform((code) => code.toLowerCase()),
  region_id: z.string().trim().min(1).optional(),
  as_of: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), { message: "Use an ISO 8601 date" })
    .optional(),
})

export type StoreOmnibusPricesQueryType = z.infer<typeof StoreOmnibusPricesQuery>
