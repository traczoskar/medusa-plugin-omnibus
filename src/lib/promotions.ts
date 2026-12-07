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
function byMedusaOrder(left: PromotionDiscount, right: PromotionDiscount): number {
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
