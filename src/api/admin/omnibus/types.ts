// Response shapes of the admin routes. Types only, so the admin bundle can
// import them without server code.
import type { VariantPriceInsight } from "../../../lib/insight"
import type { PromotionSkipReason } from "../../../lib/promotions"
import type { OmnibusReference } from "../../../lib/types"

export type { PriceStep, VariantPriceInsight } from "../../../lib/insight"
export type { PromotionSkipReason } from "../../../lib/promotions"
export type { AppliedPromotion } from "../../../lib/read"
export type { OmnibusLabel, OmnibusReference } from "../../../lib/types"

export type AdminOmnibusVariantPrice = VariantPriceInsight & { currency_code: string }

export type AdminOmnibusProductVariant = {
  id: string
  title: string | null
  sku: string | null
  /** One entry per currency with a price in effect now, sorted by currency. */
  prices: AdminOmnibusVariantPrice[]
}

export type AdminOmnibusProductResponse = {
  product_id: string
  /** The options leave the product out: it has no history. */
  excluded: boolean
  window_days: number
  variants: AdminOmnibusProductVariant[]
}

export type AdminOmnibusReportIssue = {
  variant_id: string
  variant_title: string | null
  sku: string | null
  product_id: string | null
  product_title: string | null
  currency_code: string
  current_amount: number
  regular_amount: number
  reference: OmnibusReference
  as_of: string | null
}

export type AdminOmnibusReportResponse = {
  /** Variant and currency pairs with a sale price or a recorded promotion in effect now. */
  checked: number
  /** Pairs whose regular price is above the reference, by product and variant title. */
  issues: AdminOmnibusReportIssue[]
}

export type AdminOmnibusPromotion = {
  id: string
  code: string | null
  is_automatic: boolean
  campaign_id: string | null
  starts_at: string | null
  ends_at: string | null
  /** The history has a row of the promotion in effect now or later. */
  recorded: boolean
  /** Why the history leaves it out, whatever `promotions` is set to. Null when it counts. */
  skip: PromotionSkipReason | null
}

export type AdminOmnibusPromotionsResponse = {
  /** The `promotions` option. */
  enabled: boolean
  promotion_codes: string[] | "targeted"
  /** Active automatic promotions and active ones with a counted code, by code then id. */
  promotions: AdminOmnibusPromotion[]
}
