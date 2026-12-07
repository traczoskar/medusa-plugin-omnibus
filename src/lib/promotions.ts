import { exclusionOf, isExcluded, type ExclusionFacts, type ProductExclusion } from "./exclusions"
import { currencyFractionDigits } from "./money"
import type { ResolvedOmnibusOptions } from "./options"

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
export type PromotionProduct = ExclusionFacts & {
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
export function isSupportedTargetRule(
  rule: PromotionRule
): rule is PromotionRule & { attribute: TargetRuleAttribute; operator: TargetRuleOperator } {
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
    return evaluate(rule.values, rule.operator, valuesOf(product, rule.attribute))
  })
}

/** A discount on one unit: a percentage, or a fixed amount in the row's currency. */
export type PromotionDiscount = {
  promotion_id: string
  type: "percentage" | "fixed"
  value: number
}

/**
 * A recorded promotion discount on one product, half-open like a price row.
 * `currency_code: null` applies in every currency (a percentage without a
 * currency); otherwise only in that currency.
 */
export type PromotionPoint = PromotionDiscount & {
  currency_code: string | null
  valid_from: Date
  valid_to: Date | null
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

/**
 * The metadata key that marks a code promotion as public, like a code that
 * `promotionCodes` lists. Medusa's admin stores the text "true" as `true`.
 */
export const PUBLIC_CODE_METADATA_KEY = "omnibus_public"

/** A promotion as the plugin reads it from Medusa. */
export type CatalogPromotion = {
  id: string
  code: string | null
  /** `metadata.omnibus_public` is true. */
  public_code: boolean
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
 * - `inactive`: its status is not `active`;
 * - `used_up`: its limit or its campaign's spend or usage budget is used up;
 * - `code`: applied with a code that `promotionCodes` does not list and
 *   its metadata does not mark public;
 * - `buyget`: a buy-get offer, which depends on what else is in the cart;
 * - `shipping`: a discount on shipping, not on a product;
 * - `cart_rules`: it has conditions on the cart or the customer (customer
 *   group, region, country, sales channel, cart totals);
 * - `customer_budget`: its campaign budget counts per customer, so Medusa
 *   leaves it out of a guest cart and of a customer who used it up;
 * - `target_rules`: a target rule the plugin cannot evaluate like Medusa;
 * - `fixed_across` / `once`: the discount of one unit depends on the cart;
 * - `fixed_tax`: a fixed amount whose tax setting differs from the prices
 *   of its currency, so the amount off the shown price needs tax rates;
 * - `no_value`: the promotion has no application method or value.
 */
export type PromotionSkipReason =
  | "inactive"
  | "used_up"
  | "code"
  | "buyget"
  | "shipping"
  | "cart_rules"
  | "customer_budget"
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
  /** Whether the prices of a currency include tax, from Medusa's price preferences. */
  taxInclusive: (currencyCode: string) => boolean
  /** Products that get no promotion rows. */
  exclusion: ProductExclusion
}

/**
 * Settings from the plugin options and the tax setting of each currency's
 * price preference. Like Medusa, a currency without one excludes tax.
 */
export function promotionSettings(
  options: Pick<
    ResolvedOmnibusOptions,
    "promotionCodes" | "excludeProductTags" | "excludeGiftCards"
  >,
  taxInclusiveByCurrency: ReadonlyMap<string, boolean>
): PromotionSettings {
  return {
    promotionCodes: options.promotionCodes,
    exclusion: exclusionOf(options),
    taxInclusive: (currencyCode) => taxInclusiveByCurrency.get(currencyCode) ?? false,
  }
}

function isPublicCode(promotion: CatalogPromotion, settings: PromotionSettings): boolean {
  if (promotion.public_code) return true
  if (settings.promotionCodes === "targeted") {
    return (
      promotion.application_method?.target_type === "items" &&
      promotion.application_method.target_rules.length > 0
    )
  }
  return promotion.code !== null && settings.promotionCodes.includes(promotion.code)
}

/**
 * Whether the history records a promotion: it lowers the unit price of its
 * products for every customer, it is active and it has budget left. Its
 * dates decide when it applies.
 */
export function promotionDecision(
  promotion: CatalogPromotion,
  settings: PromotionSettings
): PromotionVerdict {
  const verdict = promotionKind(promotion, settings)
  if (!verdict.recorded) return verdict
  if (promotion.status !== "active") return { recorded: false, reason: "inactive" }
  if (!promotionHasBudget(promotion)) return { recorded: false, reason: "used_up" }
  return verdict
}

/** Whether the discount of one unit is the same for every customer and cart. */
function promotionKind(promotion: CatalogPromotion, settings: PromotionSettings): PromotionVerdict {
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
  if (isPerCustomerBudget(promotion)) return { recorded: false, reason: "customer_budget" }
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

/** Whether the campaign budget counts per customer. */
function isPerCustomerBudget(promotion: CatalogPromotion): boolean {
  const type = promotion.campaign?.budget?.type
  return type === "use_by_attribute" || type === "spend_by_attribute"
}

/** Whether the promotion's own usage limit is reached. */
export function promotionLimitUsedUp(promotion: CatalogPromotion): boolean {
  return promotion.limit !== null && (promotion.used ?? 0) >= promotion.limit
}

/**
 * Whether its campaign's spend or usage budget is used up. Medusa counts
 * that budget for every promotion of the campaign, so it ends them all.
 */
export function campaignBudgetUsedUp(promotion: CatalogPromotion): boolean {
  const budget = promotion.campaign?.budget
  if (!budget || (budget.type !== "spend" && budget.type !== "usage") || budget.limit === null) {
    return false
  }
  return (budget.used ?? 0) >= budget.limit
}

function promotionHasBudget(promotion: CatalogPromotion): boolean {
  return !promotionLimitUsedUp(promotion) && !campaignBudgetUsedUp(promotion)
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

type PromotionRowFields = PromotionKey &
  Omit<PromotionPoint, "promotion_id"> & {
    /** Kept so the rows of a deleted campaign can still be found. */
    campaign_id: string | null
  }

/** `valid_from: null` means from the sync on. */
export type DesiredPromotionRow = Omit<PromotionRowFields, "valid_from"> & {
  valid_from: Date | null
}

export type StoredPromotionRow = PromotionRowFields & { id: string }

export function promotionKeyOf(key: PromotionKey): string {
  return `${key.promotion_id}|${key.product_id}`
}

/**
 * The rows a promotion should have: one per product it applies to and the
 * options do not exclude, over its interval. A promotion that is missing or
 * not recorded (see `promotionDecision`) wants none, so its rows stop
 * applying.
 */
export function desiredPromotionRows(args: {
  promotion: CatalogPromotion | null
  products: readonly PromotionProduct[]
  settings: PromotionSettings
}): DesiredPromotionRow[] {
  const { promotion } = args
  if (!promotion) return []
  const verdict = promotionDecision(promotion, args.settings)
  if (!verdict.recorded) return []
  const rules = promotion.application_method?.target_rules ?? []
  const interval = promotionInterval(promotion)
  return args.products
    .filter(
      (product) =>
        matchesTargetRules(product, rules) && !isExcluded(product, args.settings.exclusion)
    )
    .map((product) => ({
      promotion_id: promotion.id,
      product_id: product.id,
      campaign_id: promotion.campaign?.id ?? null,
      currency_code: verdict.currency_code,
      type: verdict.discount.type,
      value: verdict.discount.value,
      ...interval,
    }))
}

/**
 * The products a promotion may apply to, as one target rule that every
 * product it matches passes: an `eq` or `in` rule, by the order of
 * `TARGET_RULE_ATTRIBUTES`. `"all"` when it has no such rule, null when it
 * is not recorded. A superset: `desiredPromotionRows` still checks every
 * rule, so it only saves reading products that cannot match.
 */
export type ProductSelection = { attribute: TargetRuleAttribute; values: readonly string[] } | "all"

export function productSelection(
  promotion: CatalogPromotion,
  settings: PromotionSettings
): ProductSelection | null {
  if (!promotionDecision(promotion, settings).recorded) return null
  // Medusa compares a missing collection or type as "null", which a query
  // filter cannot select, so such a rule does not narrow.
  const rules = (promotion.application_method?.target_rules ?? []).filter(
    (rule) => isSupportedTargetRule(rule) && rule.operator !== "ne" && !rule.values.includes("null")
  )
  for (const attribute of Object.keys(TARGET_RULE_ATTRIBUTES) as TargetRuleAttribute[]) {
    const rule = rules.find((item) => item.attribute === attribute)
    if (rule) return { attribute, values: rule.values }
  }
  return "all"
}

/** Whether a stored row already holds the discount and campaign a desired row wants. */
export function samePromotionDiscount(
  row: Pick<StoredPromotionRow, "campaign_id" | "currency_code" | "type" | "value">,
  target: Pick<DesiredPromotionRow, "campaign_id" | "currency_code" | "type" | "value">
): boolean {
  return (
    row.campaign_id === target.campaign_id &&
    row.currency_code === target.currency_code &&
    row.type === target.type &&
    Math.abs(row.value - target.value) < 1e-9
  )
}
