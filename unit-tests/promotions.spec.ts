import fc from "fast-check"

import {
  applyPromotions,
  isSupportedTargetRule,
  matchesTargetRules,
  productSelection,
  TARGET_RULE_ATTRIBUTES,
  type CatalogPromotion,
  type PromotionProduct,
  type PromotionRule,
  type TargetRuleAttribute,
} from "../src/lib/promotions"
import { omnibusFromTimeline } from "../src/lib/read"
import { effectiveTimeline, type PromotionPoint } from "../src/lib/timeline"
import { insightFromHistory } from "../src/lib/insight"
import { WARSAW, at, omnibusForVariant, point } from "./helpers"

const product: PromotionProduct = {
  id: "prod_1",
  discountable: true,
  category_ids: ["pcat_a", "pcat_b"],
  collection_id: "pcol_1",
  type_id: null,
  tag_ids: [],
  is_giftcard: false,
  tag_values: [],
}

const rule = (attribute: string, operator: string, values: string[]) => ({
  attribute,
  operator,
  values,
})

describe("matchesTargetRules", () => {
  it("matches every product when there are no target rules", () => {
    expect(matchesTargetRules(product, [])).toBe(true)
  })

  it("never matches a product that is not discountable", () => {
    expect(matchesTargetRules({ ...product, discountable: false }, [])).toBe(false)
  })

  it("needs every category for eq and any category for in", () => {
    expect(matchesTargetRules(product, [rule("items.product.categories.id", "eq", ["pcat_a"])])).toBe(false)
    expect(
      matchesTargetRules(product, [rule("items.product.categories.id", "eq", ["pcat_a", "pcat_b"])])
    ).toBe(true)
    expect(matchesTargetRules(product, [rule("items.product.categories.id", "in", ["pcat_a"])])).toBe(true)
  })

  it("passes ne when the product has no value, and fails eq and in", () => {
    expect(matchesTargetRules(product, [rule("items.product.tags.id", "ne", ["ptag_1"])])).toBe(true)
    expect(matchesTargetRules(product, [rule("items.product.tags.id", "in", ["ptag_1"])])).toBe(false)
  })

  it("compares single values and a missing one like Medusa", () => {
    expect(matchesTargetRules(product, [rule("items.product.id", "eq", ["prod_1"])])).toBe(true)
    expect(matchesTargetRules(product, [rule("items.product.collection_id", "ne", ["pcol_1"])])).toBe(false)
    expect(matchesTargetRules(product, [rule("items.product.type_id", "ne", ["ptyp_1"])])).toBe(true)
    expect(matchesTargetRules(product, [rule("items.product.type_id", "eq", ["ptyp_1"])])).toBe(false)
  })

  it("needs every rule to pass", () => {
    expect(
      matchesTargetRules(product, [
        rule("items.product.categories.id", "in", ["pcat_a"]),
        rule("items.product.collection_id", "eq", ["pcol_2"]),
      ])
    ).toBe(false)
  })

  it("fails a rule it cannot evaluate", () => {
    const unsupported = [
      rule("items.product.variants.sku", "eq", ["SKU"]),
      rule("items.product.id", "gt", ["1"]),
      rule("items.product.id", "eq", []),
    ]
    for (const item of unsupported) {
      expect(isSupportedTargetRule(item)).toBe(false)
      expect(matchesTargetRules(product, [item])).toBe(false)
    }
  })
})

describe("applyPromotions", () => {
  const percent = (promotion_id: string, value: number) => ({
    promotion_id,
    type: "percentage" as const,
    value,
  })
  const fixed = (promotion_id: string, value: number) => ({
    promotion_id,
    type: "fixed" as const,
    value,
  })

  it("keeps the price without promotions", () => {
    expect(applyPromotions(99.99, [], "eur")).toBe(99.99)
  })

  it("compounds percentages on what is left", () => {
    expect(applyPromotions(100, [percent("promo_b", 10), percent("promo_a", 20)], "eur")).toBe(72)
  })

  it("applies the higher value first, mixing fixed and percentage", () => {
    // 15 off first (85), then 10% (76.5).
    expect(applyPromotions(100, [percent("promo_a", 10), fixed("promo_b", 15)], "eur")).toBe(76.5)
  })

  it("caps a fixed amount at the price, never below zero", () => {
    expect(applyPromotions(8, [fixed("promo_a", 10)], "eur")).toBe(0)
  })

  it("rounds once to the currency's minor unit", () => {
    expect(applyPromotions(9.99, [percent("promo_a", 15)], "eur")).toBe(8.49)
    expect(applyPromotions(999, [percent("promo_a", 15)], "jpy")).toBe(849)
  })
})

describe("effectiveTimeline with promotions", () => {
  const promo = (
    value: number,
    from: string,
    to: string | null,
    overrides: Partial<PromotionPoint> = {}
  ) => ({
    promotion_id: "promo_1",
    type: "percentage" as const,
    value,
    currency_code: null,
    valid_from: at(from),
    valid_to: to ? at(to) : null,
    ...overrides,
  })
  const read = (now: string, segments: ReturnType<typeof effectiveTimeline>) =>
    omnibusFromTimeline(segments, { ...WARSAW, now: at(now) })

  it("P1: a promotion is a price step, its reference is the lowest price before it", () => {
    const segments = effectiveTimeline(
      [point(120, "2026-09-01T00:00:00Z", "2026-11-10T00:00:00Z"), point(100, "2026-11-10T00:00:00Z")],
      "eur",
      [promo(20, "2026-11-27T00:00:00Z", "2026-12-01T00:00:00Z")]
    )
    expect(segments.map((segment) => segment.amount)).toEqual([120, 100, 80, 100])
    expect(read("2026-11-28T12:00:00Z", segments)).toMatchObject({
      current_amount: 80,
      as_of: "2026-11-27T00:00:00.000Z",
      reference: { amount: 100, label: "full_window" },
    })
  })

  it("P2: a promotion on top of a sale price list", () => {
    const segments = effectiveTimeline(
      [point(100, "2026-09-01T00:00:00Z"), point(90, "2026-11-20T00:00:00Z", null, "sale")],
      "eur",
      [promo(10, "2026-11-27T00:00:00Z", null)]
    )
    expect(read("2026-11-28T12:00:00Z", segments)).toMatchObject({
      current_amount: 81,
      reference: { amount: 90 },
    })
  })

  it("P3: a later reduction within the window cites the promotion price", () => {
    const segments = effectiveTimeline(
      [point(100, "2026-09-01T00:00:00Z"), point(85, "2026-12-05T00:00:00Z", null, "sale")],
      "eur",
      [promo(20, "2026-11-27T00:00:00Z", "2026-12-01T00:00:00Z")]
    )
    expect(read("2026-12-06T12:00:00Z", segments)).toMatchObject({
      current_amount: 85,
      reference: { amount: 80 },
    })
  })

  it("P9: a promotion in one currency leaves the others alone", () => {
    const rows = [point(100, "2026-09-01T00:00:00Z")]
    const promotions = [promo(10, "2026-11-27T00:00:00Z", null, { type: "fixed", currency_code: "usd" })]
    expect(effectiveTimeline(rows, "eur", promotions).map((segment) => segment.amount)).toEqual([100])
    expect(effectiveTimeline(rows, "usd", promotions).map((segment) => segment.amount)).toEqual([100, 90])
  })

  it("reports the catalog price, the promotions and the reduction from the reference", () => {
    const entries = [point(120, "2026-09-01T00:00:00Z", "2026-11-10T00:00:00Z"), point(100, "2026-11-10T00:00:00Z")]
    const promotions = [
      promo(20, "2026-11-27T00:00:00Z", "2026-12-01T00:00:00Z"),
      promo(5, "2026-11-20T00:00:00Z", null, { promotion_id: "promo_2", type: "fixed", currency_code: "eur" }),
    ]
    const result = omnibusForVariant({
      ...WARSAW,
      entries,
      promotions,
      currencyCode: "eur",
      now: at("2026-11-28T12:00:00Z"),
    })
    // 20% of 100 first (80), then 5 off (75). The step before it was 95.
    expect(result).toEqual({
      current_amount: 75,
      as_of: "2026-11-27T00:00:00.000Z",
      reference: { amount: 95, label: "full_window" },
      catalog_amount: 100,
      promotions: [
        {
          promotion_id: "promo_1",
          type: "percentage",
          value: 20,
          from: "2026-11-27T00:00:00.000Z",
          to: "2026-12-01T00:00:00.000Z",
        },
        { promotion_id: "promo_2", type: "fixed", value: 5, from: "2026-11-20T00:00:00.000Z", to: null },
      ],
      is_reduction: true,
      discount_percent: 21,
      savings_amount: 20,
    })
  })

  it("lists no promotion while no price applies", () => {
    const result = omnibusForVariant({
      ...WARSAW,
      entries: [point(100, "2026-12-01T00:00:00Z")],
      promotions: [promo(20, "2026-11-27T00:00:00Z", null)],
      currencyCode: "eur",
      now: at("2026-11-28T12:00:00Z"),
    })
    expect(result).toMatchObject({ current_amount: null, catalog_amount: null, promotions: [] })
  })
})

describe("insight with promotions", () => {
  it("counts a promotion as a sale below the regular price", () => {
    const insight = insightFromHistory(
      [point(100, "2026-09-01T00:00:00Z")],
      "eur",
      { ...WARSAW, now: at("2026-11-28T12:00:00Z") },
      [
        {
          promotion_id: "promo_1",
          type: "percentage",
          value: 10,
          currency_code: null,
          valid_from: at("2026-11-27T00:00:00Z"),
          valid_to: null,
        },
      ]
    )
    expect(insight).toMatchObject({
      current_amount: 90,
      catalog_amount: 100,
      regular_amount: 100,
      on_sale: true,
      issue: null,
      discount_percent: 10,
    })
  })
})

describe("productSelection", () => {
  const settings = {
    promotionCodes: [] as string[],
    taxInclusive: () => false,
    exclusion: { productTags: [], giftCards: false },
  }
  const promotionWith = (target_rules: PromotionRule[], overrides: Partial<CatalogPromotion> = {}) => ({
    id: "promo_1",
    code: "AUTO",
    public_code: false,
    is_automatic: true,
    is_tax_inclusive: false,
    type: "standard",
    status: "active",
    limit: null,
    used: null,
    rules: [],
    campaign: null,
    application_method: {
      type: "percentage",
      target_type: "items",
      allocation: "each",
      value: 10,
      currency_code: null,
      target_rules,
    },
    ...overrides,
  })

  it("selects every product without an eq or in rule", () => {
    expect(productSelection(promotionWith([]), settings)).toBe("all")
    expect(productSelection(promotionWith([rule("items.product.tags.id", "ne", ["ptag_1"])]), settings)).toBe(
      "all"
    )
  })

  it("narrows by one eq or in rule, products first", () => {
    expect(
      productSelection(
        promotionWith([
          rule("items.product.categories.id", "in", ["pcat_a"]),
          rule("items.product.id", "eq", ["prod_1"]),
        ]),
        settings
      )
    ).toEqual({ attribute: "items.product.id", values: ["prod_1"] })
    expect(
      productSelection(promotionWith([rule("items.product.tags.id", "eq", ["ptag_1", "ptag_2"])]), settings)
    ).toEqual({ attribute: "items.product.tags.id", values: ["ptag_1", "ptag_2"] })
  })

  it("selects nothing for a promotion the history leaves out", () => {
    expect(productSelection(promotionWith([], { status: "draft" }), settings)).toBeNull()
    expect(productSelection(promotionWith([], { type: "buyget" }), settings)).toBeNull()
  })

  it("does not narrow by a rule on a missing collection or type", () => {
    expect(
      productSelection(promotionWith([rule("items.product.collection_id", "in", ["pcol_1", "null"])]), settings)
    ).toBe("all")
  })

  it("N10: never leaves out a product the rules match", () => {
    const ids = fc.constantFrom("a", "b", "c")
    const ruleValues = fc.constantFrom("a", "b", "c", "null")
    const attribute = fc.constantFrom(...(Object.keys(TARGET_RULE_ATTRIBUTES) as TargetRuleAttribute[]))
    const targetRule = fc.record({
      attribute,
      operator: fc.constantFrom("eq", "in", "ne"),
      values: fc.uniqueArray(ruleValues, { minLength: 1, maxLength: 3 }),
    })
    const arbitraryProduct = fc.record({
      id: ids,
      discountable: fc.constant(true),
      category_ids: fc.uniqueArray(ids, { maxLength: 3 }),
      collection_id: fc.option(ids, { nil: null }),
      type_id: fc.option(ids, { nil: null }),
      tag_ids: fc.uniqueArray(ids, { maxLength: 3 }),
      is_giftcard: fc.constant(false),
      tag_values: fc.constant([] as string[]),
    })
    fc.assert(
      fc.property(fc.array(targetRule, { maxLength: 3 }), arbitraryProduct, (rules, item) => {
        const selection = productSelection(promotionWith(rules), settings)
        if (!matchesTargetRules(item, rules) || selection === "all") return
        expect(selection).not.toBeNull()
        // Like the query filter: a product value in the values, never a missing one.
        const field = TARGET_RULE_ATTRIBUTES[selection!.attribute]
        const values: readonly (string | null)[] = [item[field]].flat()
        expect(values.some((value) => value !== null && selection!.values.includes(value))).toBe(true)
      })
    )
  })
})
