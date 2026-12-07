import { planPromotionScopes } from "../src/lib/plan"
import {
  ownedPromotionRowsFilter,
  promotionLockKeys,
  promotionScopesOwn,
} from "../src/lib/promotion-scopes"
import {
  desiredPromotionRows,
  campaignBudgetUsedUp,
  promotionDecision,
  promotionLimitUsedUp,
  promotionSettings,
  type CatalogPromotion,
  type PromotionProduct,
  type PromotionSettings,
  type StoredPromotionRow,
} from "../src/lib/promotions"
import { at } from "./helpers"

const settings: PromotionSettings = {
  promotionCodes: [],
  taxInclusive: (currencyCode) => currencyCode === "eur",
  exclusion: { productTags: [], giftCards: false },
}

function promotion(overrides: Partial<CatalogPromotion> = {}): CatalogPromotion {
  return {
    id: "promo_1",
    code: "BW20",
    public_code: false,
    is_automatic: true,
    is_tax_inclusive: true,
    type: "standard",
    status: "active",
    limit: null,
    used: 0,
    rules: [],
    campaign: null,
    application_method: {
      type: "percentage",
      target_type: "items",
      allocation: "each",
      value: 20,
      currency_code: null,
      target_rules: [{ attribute: "items.product.categories.id", operator: "in", values: ["pcat_a"] }],
    },
    ...overrides,
  }
}

function method(overrides: Partial<NonNullable<CatalogPromotion["application_method"]>>) {
  return { ...promotion().application_method!, ...overrides }
}

const product = (id: string, category: string): PromotionProduct => ({
  id,
  discountable: true,
  category_ids: [category],
  collection_id: null,
  type_id: null,
  tag_ids: [],
  is_giftcard: false,
  tag_values: [],
})

describe("promotionDecision", () => {
  it("records an automatic percentage on products for every currency", () => {
    expect(promotionDecision(promotion(), settings)).toEqual({
      recorded: true,
      discount: { type: "percentage", value: 20 },
      currency_code: null,
    })
  })

  it("records a percentage on the whole order", () => {
    const verdict = promotionDecision(
      promotion({ application_method: method({ target_type: "order", allocation: "across", target_rules: [] }) }),
      settings
    )
    expect(verdict.recorded).toBe(true)
  })

  it("records a fixed amount per unit only when its tax setting matches the prices", () => {
    const fixed = method({ type: "fixed", value: 5, currency_code: "eur" })
    expect(promotionDecision(promotion({ application_method: fixed }), settings)).toMatchObject({
      recorded: true,
      currency_code: "eur",
    })
    expect(
      promotionDecision(promotion({ application_method: fixed, is_tax_inclusive: false }), settings)
    ).toEqual({ recorded: false, reason: "fixed_tax" })
  })

  it.each([
    ["code", promotion({ is_automatic: false })],
    ["buyget", promotion({ type: "buyget" })],
    ["shipping", promotion({ application_method: method({ target_type: "shipping_methods" }) })],
    ["cart_rules", promotion({ rules: [{ attribute: "customer.groups.id", operator: "in", values: ["cg_1"] }] })],
    [
      "customer_budget",
      promotion({
        campaign: { id: "camp_1", starts_at: null, ends_at: null, budget: { type: "use_by_attribute", limit: 1, used: 0 } },
      }),
    ],
    ["target_rules", promotion({ application_method: method({ target_rules: [{ attribute: "items.product.id", operator: "gt", values: ["1"] }] }) })],
    ["once", promotion({ application_method: method({ allocation: "once" }) })],
    ["fixed_across", promotion({ application_method: method({ type: "fixed", allocation: "across", currency_code: "eur" }) })],
    ["no_value", promotion({ application_method: null })],
  ])("skips %s", (reason, item) => {
    expect(promotionDecision(item, settings)).toEqual({ recorded: false, reason })
  })

  it("counts listed codes, or every code that targets products", () => {
    const coded = promotion({ is_automatic: false })
    expect(promotionDecision(coded, { ...settings, promotionCodes: ["BW20"] }).recorded).toBe(true)
    expect(promotionDecision(coded, { ...settings, promotionCodes: "targeted" }).recorded).toBe(true)
    const everything = promotion({ is_automatic: false, application_method: method({ target_rules: [] }) })
    expect(promotionDecision(everything, { ...settings, promotionCodes: "targeted" })).toEqual({
      recorded: false,
      reason: "code",
    })
  })

  it("counts a code its metadata marks public, without listing it", () => {
    const marked = promotion({ is_automatic: false, public_code: true })
    expect(promotionDecision(marked, settings).recorded).toBe(true)
    expect(promotionDecision({ ...marked, public_code: false }, settings)).toEqual({
      recorded: false,
      reason: "code",
    })
  })
})

describe("desiredPromotionRows", () => {
  const products = [product("prod_a", "pcat_a"), product("prod_b", "pcat_b")]

  it("wants a row per matching product over the campaign dates", () => {
    const campaign = {
      id: "camp_1",
      starts_at: at("2026-11-27T00:00:00Z"),
      ends_at: at("2026-12-01T00:00:00Z"),
      budget: null,
    }
    expect(desiredPromotionRows({ promotion: promotion({ campaign }), products, settings })).toEqual([
      {
        promotion_id: "promo_1",
        product_id: "prod_a",
        campaign_id: "camp_1",
        currency_code: null,
        type: "percentage",
        value: 20,
        valid_from: campaign.starts_at,
        valid_to: campaign.ends_at,
      },
    ])
  })

  it.each([
    ["missing", null],
    ["draft", promotion({ status: "draft" })],
    ["used up", promotion({ limit: 10, used: 10 })],
    [
      "over its campaign budget",
      promotion({
        campaign: { id: "camp_1", starts_at: null, ends_at: null, budget: { type: "usage", limit: 5, used: 5 } },
      }),
    ],
    ["skipped", promotion({ type: "buyget" })],
  ])("wants nothing when %s", (_name, item) => {
    expect(desiredPromotionRows({ promotion: item, products, settings })).toEqual([])
  })
  it("wants nothing for a product the options exclude", () => {
    const tagged = { ...product("prod_c", "pcat_a"), tag_values: ["no-omnibus"] }
    const giftCard = { ...product("prod_d", "pcat_a"), is_giftcard: true }
    const rows = desiredPromotionRows({
      promotion: promotion(),
      products: [products[0]!, tagged, giftCard],
      settings: { ...settings, exclusion: { productTags: ["no-omnibus"], giftCards: true } },
    })
    expect(rows.map((row) => row.product_id)).toEqual(["prod_a"])
  })
})

describe("planPromotionScopes", () => {
  const now = at("2026-11-28T12:00:00Z")
  const stored = (overrides: Partial<StoredPromotionRow> = {}): StoredPromotionRow => ({
    id: "row_1",
    promotion_id: "promo_1",
    product_id: "prod_a",
    campaign_id: null,
    currency_code: null,
    type: "percentage",
    value: 20,
    valid_from: at("2026-11-27T00:00:00Z"),
    valid_to: null,
    ...overrides,
  })
  const wanted = {
    promotion_id: "promo_1",
    product_id: "prod_a",
    campaign_id: null,
    currency_code: null,
    type: "percentage" as const,
    value: 20,
    valid_from: at("2026-11-27T00:00:00Z"),
    valid_to: null,
  }

  it("keeps a row that already holds the discount", () => {
    const changes = planPromotionScopes({
      scopes: [{ promotion_id: "promo_1", product_ids: null }],
      rows: [stored()],
      desired: [wanted],
      now,
    })
    expect(changes).toEqual({ drop: [], end: [], extend: [], create: [] })
  })

  it("ends the row of a product that left the promotion, and leaves other promotions alone", () => {
    const changes = planPromotionScopes({
      scopes: [{ promotion_id: "promo_1", product_ids: null }],
      rows: [stored(), stored({ id: "row_2", promotion_id: "promo_2" })],
      desired: [],
      now,
    })
    expect(changes.end).toEqual([{ id: "row_1", valid_to: now }])
    expect(changes.drop).toEqual([])
  })

  it("switches the row when the promotion moves to another campaign", () => {
    const changes = planPromotionScopes({
      scopes: [{ promotion_id: "promo_1", product_ids: null }],
      rows: [stored()],
      desired: [{ ...wanted, campaign_id: "camp_2" }],
      now,
    })
    expect(changes.end).toEqual([{ id: "row_1", valid_to: now }])
    expect(changes.create).toEqual([{ ...wanted, campaign_id: "camp_2", valid_from: now }])
  })

  it("switches the row when the value changes", () => {
    const changes = planPromotionScopes({
      scopes: [{ promotion_id: "promo_1", product_ids: ["prod_a"] }],
      rows: [stored()],
      desired: [{ ...wanted, value: 30 }],
      now,
    })
    expect(changes.end).toEqual([{ id: "row_1", valid_to: now }])
    expect(changes.create).toEqual([{ ...wanted, value: 30, valid_from: now }])
  })
})

describe("promotionDecision", () => {
  it("leaves out an inactive or used-up promotion after a cart-dependent one", () => {
    expect(promotionDecision(promotion({ status: "inactive" }), settings)).toEqual({
      recorded: false,
      reason: "inactive",
    })
    expect(promotionDecision(promotion({ limit: 3, used: 3 }), settings)).toEqual({
      recorded: false,
      reason: "used_up",
    })
    expect(promotionDecision(promotion({ type: "buyget", status: "inactive" }), settings)).toEqual({
      recorded: false,
      reason: "buyget",
    })
  })
})

describe("used-up checks", () => {
  const budget = (type: string, limit: number | null, used: number) =>
    promotion({ campaign: { id: "camp_1", starts_at: null, ends_at: null, budget: { type, limit, used } } })

  it("tells the promotion's own limit from its campaign's budget", () => {
    expect(promotionLimitUsedUp(promotion({ limit: 2, used: 2 }))).toBe(true)
    expect(promotionLimitUsedUp(promotion({ limit: 2, used: 1 }))).toBe(false)
    expect(campaignBudgetUsedUp(promotion({ limit: 2, used: 2 }))).toBe(false)
    expect(campaignBudgetUsedUp(budget("usage", 3, 3))).toBe(true)
    expect(campaignBudgetUsedUp(budget("spend", 100, 99.5))).toBe(false)
    expect(campaignBudgetUsedUp(budget("use_by_attribute", 1, 1))).toBe(false)
    expect(campaignBudgetUsedUp(budget("usage", null, 10))).toBe(false)
  })
})

describe("promotionSettings", () => {
  it("treats a currency without a price preference as tax-exclusive, like Medusa", () => {
    const fromOptions = promotionSettings(
      { promotionCodes: ["BW20"], excludeProductTags: ["no-omnibus"], excludeGiftCards: true },
      new Map([["eur", true]])
    )
    expect(fromOptions.taxInclusive("eur")).toBe(true)
    expect(fromOptions.taxInclusive("usd")).toBe(false)
    expect(fromOptions.promotionCodes).toEqual(["BW20"])
    expect(fromOptions.exclusion).toEqual({ productTags: ["no-omnibus"], giftCards: true })
  })
})

describe("promotion scopes", () => {
  const scopes = [
    { promotion_id: "promo_b", product_ids: ["prod_2", "prod_1"] },
    { promotion_id: "promo_a", product_ids: ["prod_1", "prod_2"] },
    { promotion_id: "promo_c", product_ids: null },
    { promotion_id: "promo_c", product_ids: ["prod_9"] },
  ]

  it("owns whole promotions and the products of the others", () => {
    const owns = promotionScopesOwn(scopes)
    expect(owns({ promotion_id: "promo_c", product_id: "prod_5" })).toBe(true)
    expect(owns({ promotion_id: "promo_a", product_id: "prod_2" })).toBe(true)
    expect(owns({ promotion_id: "promo_a", product_id: "prod_3" })).toBe(false)
    expect(owns({ promotion_id: "promo_x", product_id: "prod_1" })).toBe(false)
  })

  it("filters the database for exactly those rows, sharing conditions", () => {
    expect(ownedPromotionRowsFilter(scopes)).toEqual({
      $or: [
        { promotion_id: ["promo_a", "promo_b"], product_id: ["prod_1", "prod_2"] },
        { promotion_id: ["promo_c"] },
      ],
    })
  })

  it("locks each promotion once, sorted", () => {
    expect(promotionLockKeys(["promo_b", "promo_a", "promo_b"])).toEqual([
      "medusa-plugin-omnibus:promotion:promo_a",
      "medusa-plugin-omnibus:promotion:promo_b",
    ])
  })
})
