import { currencyFractionDigits } from "./money"

/**
 * Product attributes a promotion's target rules can test, as Medusa names
 * them, and the field of `PromotionProduct` each one reads.
 */
export const TARGET_RULE_ATTRIBUTES = {
  "items.product.id": "id",
  "items.product.categories.id": "category_ids",
  "items.product.collection_id": "collection_id",
  "items.product.type_id": "type_id",
  "items.product.tags.id": "tag_ids",
} as const

export type TargetRuleAttribute = keyof typeof TARGET_RULE_ATTRIBUTES

/** Operators the plugin evaluates like Medusa. Numeric operators are not supported. */
export const TARGET_RULE_OPERATORS = ["eq", "in", "ne"] as const

export type TargetRuleOperator = (typeof TARGET_RULE_OPERATORS)[number]

export type PromotionRule = {
  attribute: string
  operator: string
  values: readonly string[]
}

/**
 * What a target rule can see of a product. Categories are the product's
 * own categories, without their parents, as in a Medusa cart.
 */
export type PromotionProduct = {
  id: string
  discountable: boolean
  category_ids: readonly string[]
  collection_id: string | null
  type_id: string | null
  tag_ids: readonly string[]
}

export function isTargetRuleAttribute(attribute: string): attribute is TargetRuleAttribute {
  return Object.prototype.hasOwnProperty.call(TARGET_RULE_ATTRIBUTES, attribute)
}

export function isTargetRuleOperator(operator: string): operator is TargetRuleOperator {
  return (TARGET_RULE_OPERATORS as readonly string[]).includes(operator)
}

/** Whether the plugin can evaluate a rule exactly like Medusa. */
export function isSupportedTargetRule(rule: PromotionRule): boolean {
  return (
    isTargetRuleAttribute(rule.attribute) &&
    isTargetRuleOperator(rule.operator) &&
    rule.values.length > 0
  )
}

/**
 * The values a rule compares, as Medusa reads them from a cart item: a list
 * for categories and tags, a single value otherwise. A missing single value
 * is compared as the text "null", like Medusa.
 */
function valuesOf(product: PromotionProduct, attribute: TargetRuleAttribute): unknown[] {
  const value = product[TARGET_RULE_ATTRIBUTES[attribute]]
  return Array.isArray(value) ? value : [value]
}

/**
 * Medusa's `evaluateRuleValueCondition` for `eq`, `in` and `ne`:
 *
 * - no value to check: only `ne` passes;
 * - `eq`: every value of the product is one of the rule's values;
 * - `in`: at least one value of the product is one of them;
 * - `ne`: none of the product's values is one of them.
 */
function evaluate(
  ruleValues: readonly string[],
  operator: TargetRuleOperator,
  values: readonly unknown[]
): boolean {
  if (values.length === 0) return operator === "ne"
  const allowed = new Set(ruleValues)
  switch (operator) {
    case "eq":
      return values.every((value) => allowed.has(`${value}`))
    case "in":
      return values.some((value) => allowed.has(`${value}`))
    case "ne":
      return values.every((value) => !allowed.has(`${value}`))
  }
}

/**
 * Whether a promotion with these target rules applies to a product, as in
 * Medusa: every rule must pass, and a product that is not discountable
 * never gets a promotion. Expects rules that `isSupportedTargetRule` accepts;
 * any other rule fails.
 */
export function matchesTargetRules(
  product: PromotionProduct,
  rules: readonly PromotionRule[]
): boolean {
  if (!product.discountable) return false
  return rules.every((rule) => {
    if (!isSupportedTargetRule(rule)) return false
    const attribute = rule.attribute as TargetRuleAttribute
    return evaluate(rule.values, rule.operator as TargetRuleOperator, valuesOf(product, attribute))
  })
}

/** A discount on one unit: a percentage, or a fixed amount in the row's currency. */
export type PromotionDiscount = {
  promotion_id: string
  type: "percentage" | "fixed"
  value: number
}

/**
 * Medusa's order: the higher `value` first, then the promotion id so the
 * result never depends on the order rows were read in.
 */
export function byMedusaOrder(left: PromotionDiscount, right: PromotionDiscount): number {
  return right.value - left.value || left.promotion_id.localeCompare(right.promotion_id)
}

function roundToCurrency(amount: number, currencyCode: string): number {
  const factor = 10 ** currencyFractionDigits(currencyCode)
  return Math.round(amount * factor) / factor
}

/**
 * The unit price after the promotions, as Medusa computes the adjustments of
 * one unit in a cart: each promotion takes from what the previous ones left,
 * a percentage of that remainder or a fixed amount capped at it. The result
 * is rounded once to the currency's minor unit and is never negative.
 */
export function applyPromotions(
  amount: number,
  discounts: readonly PromotionDiscount[],
  currencyCode: string
): number {
  if (discounts.length === 0) return amount
  let remaining = amount
  for (const discount of [...discounts].sort(byMedusaOrder)) {
    const off =
      discount.type === "percentage"
        ? (remaining * Math.min(Math.max(discount.value, 0), 100)) / 100
        : Math.min(Math.max(discount.value, 0), remaining)
    remaining -= off
  }
  return Math.max(roundToCurrency(remaining, currencyCode), 0)
}

/** A promotion as the plugin reads it from Medusa. */
export type CatalogPromotion = {
  id: string
  code: string | null
  is_automatic: boolean
  is_tax_inclusive: boolean
  type: string
  status: string
  limit: number | null
  used: number | null
  /** Cart rules: customer group, region, country, sales channel, totals. */
  rules: PromotionRule[]
  campaign: {
    id: string
    starts_at: Date | null
    ends_at: Date | null
    budget: { type: string; limit: number | null; used: number | null } | null
  } | null
  application_method: {
    type: string
    target_type: string
    allocation: string | null
    value: number | null
    currency_code: string | null
    target_rules: PromotionRule[]
  } | null
}

/**
 * Why the plugin leaves a promotion out of the history:
 *
 * - `code`: applied with a code that `promotionCodes` does not list;
 * - `buyget`: a buy-get offer, which depends on what else is in the cart;
 * - `shipping`: a discount on shipping, not on a product;
 * - `cart_rules`: it has conditions on the cart or the customer (customer
 *   group, region, country, sales channel, cart totals);
 * - `target_rules`: a target rule the plugin cannot evaluate like Medusa;
 * - `fixed_across` / `once`: the discount of one unit depends on the cart;
 * - `fixed_tax`: a fixed amount whose tax setting differs from the prices
 *   of its currency, so the amount off the shown price needs tax rates;
 * - `no_value`: the promotion has no application method or value.
 */
export type PromotionSkipReason =
  | "code"
  | "buyget"
  | "shipping"
  | "cart_rules"
  | "target_rules"
  | "fixed_across"
  | "once"
  | "fixed_tax"
  | "no_value"

export type PromotionVerdict =
  | { recorded: true; discount: Omit<PromotionDiscount, "promotion_id">; currency_code: string | null }
  | { recorded: false; reason: PromotionSkipReason }

export type PromotionSettings = {
  promotionCodes: readonly string[] | "targeted"
  /**
   * Whether the prices of a currency include tax, from Medusa's price
   * preferences. Null when unknown.
   */
  taxInclusive: (currencyCode: string) => boolean | null
}

function isPublicCode(promotion: CatalogPromotion, settings: PromotionSettings): boolean {
  if (settings.promotionCodes === "targeted") {
    return (
      promotion.application_method?.target_type === "items" &&
      promotion.application_method.target_rules.length > 0
    )
  }
  return promotion.code !== null && settings.promotionCodes.includes(promotion.code)
}

/**
 * Whether a promotion lowers the unit price of its products for every
 * customer, so it counts as a public price reduction the history records.
 * Independent of its status and dates: those decide when it applies.
 */
export function promotionVerdict(
  promotion: CatalogPromotion,
  settings: PromotionSettings
): PromotionVerdict {
  const method = promotion.application_method
  if (!method || method.value === null || method.value <= 0) {
    return { recorded: false, reason: "no_value" }
  }
  if (!promotion.is_automatic && !isPublicCode(promotion, settings)) {
    return { recorded: false, reason: "code" }
  }
  if (promotion.type === "buyget") return { recorded: false, reason: "buyget" }
  if (method.target_type === "shipping_methods") return { recorded: false, reason: "shipping" }
  if (promotion.rules.length > 0) return { recorded: false, reason: "cart_rules" }
  if (!method.target_rules.every(isSupportedTargetRule)) {
    return { recorded: false, reason: "target_rules" }
  }
  if (method.allocation === "once") return { recorded: false, reason: "once" }
  if (method.type === "percentage") {
    return {
      recorded: true,
      discount: { type: "percentage", value: method.value },
      currency_code: method.currency_code,
    }
  }
  if (method.allocation !== "each" || method.target_type !== "items") {
    return { recorded: false, reason: "fixed_across" }
  }
  const currencyCode = method.currency_code
  if (!currencyCode || settings.taxInclusive(currencyCode) !== promotion.is_tax_inclusive) {
    return { recorded: false, reason: "fixed_tax" }
  }
  return {
    recorded: true,
    discount: { type: "fixed", value: method.value },
    currency_code: currencyCode,
  }
}

/**
 * Whether a promotion can still be used: its own limit and its campaign's
 * spend or usage budget are not used up. Budgets per customer never end it.
 */
export function promotionHasBudget(promotion: CatalogPromotion): boolean {
  if (promotion.limit !== null && (promotion.used ?? 0) >= promotion.limit) return false
  const budget = promotion.campaign?.budget
  if (budget && (budget.type === "spend" || budget.type === "usage") && budget.limit !== null) {
    return (budget.used ?? 0) < budget.limit
  }
  return true
}

/** The interval a promotion applies in: its campaign's dates, otherwise from the sync on. */
export function promotionInterval(promotion: CatalogPromotion): {
  valid_from: Date | null
  valid_to: Date | null
} {
  return {
    valid_from: promotion.campaign?.starts_at ?? null,
    valid_to: promotion.campaign?.ends_at ?? null,
  }
}

/** One product of one promotion: the key of a promotion history row. */
export type PromotionKey = {
  promotion_id: string
  product_id: string
}

export type DesiredPromotionRow = PromotionKey & {
  /** Kept so the rows of a deleted campaign can still be found. */
  campaign_id: string | null
  code: string | null
  currency_code: string | null
  type: PromotionDiscount["type"]
  value: number
  valid_from: Date | null
  valid_to: Date | null
}

export type StoredPromotionRow = PromotionKey & {
  id: string
  currency_code: string | null
  type: PromotionDiscount["type"]
  value: number
  valid_from: Date
  valid_to: Date | null
}

export function promotionKeyOf(key: PromotionKey): string {
  return `${key.promotion_id}|${key.product_id}`
}

/**
 * The rows a promotion should have: one per product it applies to, over its
 * interval. A promotion that is missing, not active, used up or not recorded
 * (see `promotionVerdict`) wants none, so its rows stop applying.
 */
export function desiredPromotionRows(args: {
  promotion: CatalogPromotion | null
  products: readonly PromotionProduct[]
  settings: PromotionSettings
}): DesiredPromotionRow[] {
  const { promotion } = args
  if (!promotion || promotion.status !== "active" || !promotionHasBudget(promotion)) return []
  const verdict = promotionVerdict(promotion, args.settings)
  if (!verdict.recorded) return []
  const rules = promotion.application_method?.target_rules ?? []
  const interval = promotionInterval(promotion)
  return args.products
    .filter((product) => matchesTargetRules(product, rules))
    .map((product) => ({
      promotion_id: promotion.id,
      product_id: product.id,
      campaign_id: promotion.campaign?.id ?? null,
      code: promotion.code,
      currency_code: verdict.currency_code,
      type: verdict.discount.type,
      value: verdict.discount.value,
      ...interval,
    }))
}

/** Whether a stored row already holds the discount a desired row wants. */
export function samePromotionDiscount(
  row: Pick<StoredPromotionRow, "currency_code" | "type" | "value">,
  target: Pick<DesiredPromotionRow, "currency_code" | "type" | "value">
): boolean {
  return (
    row.currency_code === target.currency_code &&
    row.type === target.type &&
    Math.abs(row.value - target.value) < 1e-9
  )
}
