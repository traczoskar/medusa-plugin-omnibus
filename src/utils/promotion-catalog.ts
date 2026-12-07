import { toAmount } from "../lib/money"
import { asRecord, readString, toCount, toDate } from "../lib/parse"
import {
  PUBLIC_CODE_METADATA_KEY,
  type CatalogPromotion,
  type ProductSelection,
  type PromotionProduct,
  type PromotionRule,
  type TargetRuleAttribute,
} from "../lib/promotions"
import { EXCLUSION_FIELDS, exclusionFactsOf } from "./exclusions"
import { chunks, type Query } from "./query"

/**
 * Reads promotions, products and price preferences through Query and
 * normalizes them into the types of `src/lib/promotions.ts`. A promotion or
 * product the plugin cannot read safely is dropped here.
 */

const PAGE = 500

const RULE_FIELDS = ["attribute", "operator", "values.value"]

const PROMOTION_FIELDS = [
  "id",
  "code",
  "metadata",
  "is_automatic",
  "is_tax_inclusive",
  "type",
  "status",
  "limit",
  "used",
  ...RULE_FIELDS.map((field) => `rules.${field}`),
  "campaign.id",
  "campaign.starts_at",
  "campaign.ends_at",
  "campaign.budget.type",
  "campaign.budget.limit",
  "campaign.budget.used",
  "application_method.type",
  "application_method.target_type",
  "application_method.allocation",
  "application_method.value",
  "application_method.currency_code",
  ...RULE_FIELDS.map((field) => `application_method.target_rules.${field}`),
]

const PRODUCT_FIELDS = [
  "id",
  "discountable",
  "categories.id",
  "collection_id",
  "type_id",
  "tags.id",
  ...EXCLUSION_FIELDS,
]

function toRules(value: unknown): PromotionRule[] | null {
  if (!Array.isArray(value)) return []
  const rules: PromotionRule[] = []
  for (const item of value) {
    const record = asRecord(item)
    const attribute = readString(record, "attribute")
    const operator = readString(record, "operator")
    if (!attribute || !operator) return null
    const values = Array.isArray(record?.values) ? record.values : []
    rules.push({
      attribute,
      operator,
      values: values
        .map((entry) => asRecord(entry)?.value)
        .filter((entry): entry is string => typeof entry === "string"),
    })
  }
  return rules
}

/** `true`, or the text "true" that an API client may have stored. */
function isPublicCodeFlag(value: unknown): boolean {
  return value === true || value === "true"
}

function toCatalogPromotion(value: unknown): CatalogPromotion | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  const type = readString(record, "type")
  const status = readString(record, "status")
  const rules = toRules(record?.rules)
  if (!record || !id || !type || !status || !rules) return null

  const campaignRecord = asRecord(record.campaign)
  const budgetRecord = asRecord(campaignRecord?.budget)
  const campaignId = readString(campaignRecord, "id")
  const campaign = campaignId
    ? {
        id: campaignId,
        starts_at: toDate(campaignRecord?.starts_at),
        ends_at: toDate(campaignRecord?.ends_at),
        budget: budgetRecord
          ? {
              type: readString(budgetRecord, "type") ?? "",
              limit: toAmount(budgetRecord.limit),
              used: toAmount(budgetRecord.used),
            }
          : null,
      }
    : null

  const methodRecord = asRecord(record.application_method)
  let applicationMethod: CatalogPromotion["application_method"] = null
  if (methodRecord) {
    const targetRules = toRules(methodRecord.target_rules)
    const methodType = readString(methodRecord, "type")
    const targetType = readString(methodRecord, "target_type")
    if (!targetRules || !methodType || !targetType) return null
    applicationMethod = {
      type: methodType,
      target_type: targetType,
      allocation: readString(methodRecord, "allocation"),
      value: toAmount(methodRecord.value),
      currency_code: readString(methodRecord, "currency_code")?.toLowerCase() ?? null,
      target_rules: targetRules,
    }
  }

  return {
    id,
    code: readString(record, "code"),
    public_code: isPublicCodeFlag(asRecord(record.metadata)?.[PUBLIC_CODE_METADATA_KEY]),
    is_automatic: record.is_automatic === true,
    is_tax_inclusive: record.is_tax_inclusive === true,
    type,
    status,
    limit: toCount(record.limit),
    used: toCount(record.used),
    rules,
    campaign,
    application_method: applicationMethod,
  }
}

function idsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => readString(asRecord(entry), "id"))
    .filter((id): id is string => id !== null)
}

function toPromotionProduct(value: unknown): PromotionProduct | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  if (!record || !id) return null
  return {
    id,
    ...exclusionFactsOf(record),
    discountable: record.discountable !== false,
    category_ids: idsOf(record.categories),
    collection_id: readString(record, "collection_id"),
    type_id: readString(record, "type_id"),
    tag_ids: idsOf(record.tags),
  }
}

/** Promotions by id. Deleted and unknown ids are absent. */
export async function loadPromotions(
  query: Query,
  promotionIds: readonly string[]
): Promise<Map<string, CatalogPromotion>> {
  const promotions = new Map<string, CatalogPromotion>()
  for (const ids of chunks(promotionIds)) {
    const { data } = await query.graph({
      entity: "promotion",
      fields: PROMOTION_FIELDS,
      filters: { id: ids },
    })
    for (const entry of data) {
      const promotion = toCatalogPromotion(entry)
      if (promotion) promotions.set(promotion.id, promotion)
    }
  }
  return promotions
}

/**
 * Ids of the active promotions that may lower a public price: automatic
 * ones, and those with a code `promotionCodes` counts (every code for
 * `"targeted"`) or that their metadata marks public.
 */
export async function listCandidatePromotionIds(
  query: Query,
  promotionCodes: readonly string[] | "targeted"
): Promise<string[]> {
  const filters: Array<Record<string, unknown>> = [{ status: "active", is_automatic: true }]
  if (promotionCodes === "targeted") {
    filters.push({ status: "active", is_automatic: false })
  } else {
    if (promotionCodes.length > 0) filters.push({ status: "active", code: [...promotionCodes] })
    // A JSON field filter: Postgres compares the text of the value, so the
    // text "true" matches as well.
    filters.push({
      status: "active",
      is_automatic: false,
      metadata: { [PUBLIC_CODE_METADATA_KEY]: true },
    })
  }
  const ids = new Set<string>()
  for (const filter of filters) {
    for (let skip = 0; ; skip += PAGE) {
      const { data } = await query.graph({
        entity: "promotion",
        fields: ["id"],
        filters: filter,
        pagination: { skip, take: PAGE, order: { id: "ASC" } },
      })
      for (const entry of data) {
        const id = readString(asRecord(entry), "id")
        if (id) ids.add(id)
      }
      if (data.length < PAGE) break
    }
  }
  return [...ids].sort()
}

/** Ids of the promotions in a campaign now. */
export async function listCampaignPromotionIds(
  query: Query,
  campaignIds: readonly string[]
): Promise<string[]> {
  const ids = new Set<string>()
  for (const chunk of chunks(campaignIds)) {
    const { data } = await query.graph({
      entity: "promotion",
      fields: ["id"],
      filters: { campaign_id: chunk },
    })
    for (const entry of data) {
      const id = readString(asRecord(entry), "id")
      if (id) ids.add(id)
    }
  }
  return [...ids].sort()
}

/** The products with these ids. Deleted ones are absent. */
export async function loadPromotionProducts(
  query: Query,
  productIds: readonly string[]
): Promise<PromotionProduct[]> {
  const products: PromotionProduct[] = []
  for (const ids of chunks(productIds)) {
    const { data } = await query.graph({
      entity: "product",
      fields: PRODUCT_FIELDS,
      filters: { id: ids },
    })
    for (const entry of data) {
      const product = toPromotionProduct(entry)
      if (product) products.push(product)
    }
  }
  return products
}

/** Query filters on products for each target rule attribute. */
const PRODUCT_FILTERS: Record<TargetRuleAttribute, (ids: string[]) => Record<string, unknown>> = {
  "items.product.id": (ids) => ({ id: ids }),
  "items.product.categories.id": (ids) => ({ categories: { id: ids } }),
  "items.product.collection_id": (ids) => ({ collection_id: ids }),
  "items.product.type_id": (ids) => ({ type_id: ids }),
  "items.product.tags.id": (ids) => ({ tags: { id: ids } }),
}

/** The products that pass `filters`, page by page, into `into` by id. */
async function loadProductPages(
  query: Query,
  filters: Record<string, unknown>,
  into: Map<string, PromotionProduct>
): Promise<void> {
  for (let skip = 0; ; skip += PAGE) {
    const { data } = await query.graph({
      entity: "product",
      fields: PRODUCT_FIELDS,
      filters,
      pagination: { skip, take: PAGE, order: { id: "ASC" } },
    })
    for (const entry of data) {
      const product = toPromotionProduct(entry)
      if (product) into.set(product.id, product)
    }
    if (data.length < PAGE) break
  }
}

/**
 * The products the selections of whole promotions may apply to (see
 * `productSelection`): every product when one of them selects all, else
 * only those of its products, categories, collections, types or tags.
 */
export async function loadSelectedProducts(
  query: Query,
  selections: readonly ProductSelection[]
): Promise<PromotionProduct[]> {
  const products = new Map<string, PromotionProduct>()
  if (selections.includes("all")) {
    await loadProductPages(query, {}, products)
  } else {
    for (const selection of selections) {
      if (selection === "all") continue
      for (const ids of chunks(selection.values)) {
        await loadProductPages(query, PRODUCT_FILTERS[selection.attribute](ids), products)
      }
    }
  }
  return [...products.values()]
}

/**
 * Whether the prices of each currency include tax, from Medusa's price
 * preferences of type `currency_code`. A currency without a preference is
 * absent.
 */
export async function loadTaxInclusiveCurrencies(query: Query): Promise<Map<string, boolean>> {
  const { data } = await query.graph({
    entity: "price_preference",
    fields: ["attribute", "value", "is_tax_inclusive"],
    filters: { attribute: "currency_code" },
  })
  const byCurrency = new Map<string, boolean>()
  for (const entry of data) {
    const record = asRecord(entry)
    const code = readString(record, "value")
    if (code) byCurrency.set(code.toLowerCase(), record?.is_tax_inclusive === true)
  }
  return byCurrency
}
