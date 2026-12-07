// Response shapes of the plugin's admin routes. The admin bundle does not
// import server code, so they are repeated here.

export type OmnibusLabel = "full_window" | "partial_window"

export type OmnibusReference = {
  amount: number
  label: OmnibusLabel
}

export type PriceStep = {
  amount: number
  from: string
  to: string | null
}

export type VariantPrice = {
  currency_code: string
  current_amount: number | null
  as_of: string | null
  reference: OmnibusReference | null
  regular_amount: number | null
  on_sale: boolean
  issue: "regular_above_reference" | null
  steps: PriceStep[]
}

export type ProductResponse = {
  product_id: string
  window_days: number
  variants: Array<{
    id: string
    title: string | null
    sku: string | null
    prices: VariantPrice[]
  }>
}

export type ReportIssue = {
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

export type ReportResponse = {
  checked: number
  issues: ReportIssue[]
}
