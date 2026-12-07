import { createCustomerGroupsWorkflow } from "@medusajs/medusa/core-flows"
import type { MedusaSuiteOptions } from "@medusajs/test-utils"
import type {
  IEventBusModuleService,
  IOrderModuleService,
  IPromotionModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules, OrderWorkflowEvents } from "@medusajs/framework/utils"

import { config as reconcileJobConfig } from "../../src/jobs/medusa-plugin-omnibus-reconcile"
import { PUBLIC_CODE_METADATA_KEY } from "../../src/lib/promotions"
import { listCandidatePromotionIds, loadSelectedProducts } from "../../src/utils/promotion-catalog"
import { queryOf } from "../../src/utils/query"
import { recordAll } from "../../src/utils/record-all"
import { recordAllPromotions } from "../../src/utils/record-all-promotions"
import { daysAgo, isOpen, omnibus, responseOf, seedHistory, type Shop, waitFor } from "./fixtures"

/**
 * The promotion tests. They run in the suite of `omnibus.spec.ts`: one
 * Medusa app per Jest process, since a second app in the same process fails
 * to load its modules.
 */
export function promotionTests({ api }: MedusaSuiteOptions, shop: Shop) {
  const { settle, createProduct, adminHeaders, storePrices } = shop
  let container: MedusaContainer

  beforeEach(() => {
    container = shop.container
  })

  async function promotionRows(productId: string) {
    const history = await omnibus(container).listPromotionHistory({ product_ids: [productId] })
    return history[productId] ?? []
  }

  type PromotionSetup = {
    code: string
    is_automatic?: boolean
    status?: "active" | "draft" | "inactive"
    type?: "percentage" | "fixed"
    value?: number
    target_rules?: Array<{ attribute: string; operator: string; values: string[] }>
    rules?: Array<{ attribute: string; operator: string; values: string[] }>
    starts_at?: Date
    /** A campaign budget of this many uses. */
    usage_limit?: number
    /** An existing campaign to add the promotion to. */
    campaign_id?: string
  }

  /** Creates a promotion through the admin API, like the admin dashboard. */
  async function createPromotion(headers: Record<string, string>, setup: PromotionSetup) {
    const type = setup.type ?? "percentage"
    const response = await api.post(
      "/admin/promotions",
      {
        code: setup.code,
        type: "standard",
        status: setup.status ?? "active",
        is_automatic: setup.is_automatic ?? true,
        application_method: {
          type,
          target_type: "items",
          allocation: "each",
          max_quantity: 10,
          value: setup.value ?? 20,
          ...(type === "fixed" ? { currency_code: "eur" } : {}),
          target_rules: setup.target_rules ?? [],
        },
        rules: setup.rules ?? [],
        ...(setup.campaign_id ? { campaign_id: setup.campaign_id } : {}),
        ...(setup.starts_at || setup.usage_limit
          ? {
              campaign: {
                name: `Campaign ${setup.code}`,
                campaign_identifier: `campaign-${setup.code}`,
                ...(setup.starts_at ? { starts_at: setup.starts_at.toISOString() } : {}),
                ...(setup.usage_limit
                  ? { budget: { type: "usage", limit: setup.usage_limit } }
                  : {}),
              },
            }
          : {}),
      },
      { headers }
    ).catch((error: { response?: { data?: unknown } }) => {
      throw new Error(`POST /admin/promotions: ${JSON.stringify(error.response?.data)}`)
    })
    await settle()
    return response.data.promotion.id as string
  }

  const productRule = (productId: string) => ({
    attribute: "items.product.id",
    operator: "in",
    values: [productId],
  })

  it("P1: records an automatic promotion and counts it in the store price", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [[100, daysAgo(60), null]])
    const headers = await adminHeaders()
    const created = new Date()
    // The campaign started yesterday, but nobody paid its price before it
    // existed: the history records it from the sync on.
    const promotionId = await createPromotion(headers, {
      code: "AUTO20",
      target_rules: [productRule(productId)],
      starts_at: daysAgo(1),
    })
    const rows = await waitFor(() => promotionRows(productId), (found) => found.length === 1)
    expect(rows[0]).toMatchObject({
      promotion_id: promotionId,
      type: "percentage",
      value: 20,
      currency_code: null,
      valid_to: null,
    })
    expect(rows[0]!.valid_from.getTime()).toBeGreaterThanOrEqual(created.getTime() - 1000)
    const started = rows[0]!.valid_from

    const response = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(response.data.prices[variantId]).toEqual({
      current_amount: 80,
      as_of: started.toISOString(),
      reference: { amount: 100, label: "full_window" },
      catalog_amount: 100,
      promotions: [
        {
          promotion_id: promotionId,
          type: "percentage",
          value: 20,
          from: started.toISOString(),
          to: null,
        },
      ],
      is_reduction: true,
      discount_percent: 20,
      savings_amount: 20,
    })

    // The admin dashboard deactivates a promotion with POST /admin/promotions/:id.
    await api.post(`/admin/promotions/${promotionId}`, { status: "inactive" }, { headers })
    await settle()
    await waitFor(() => promotionRows(productId), (found) => found.every((row) => row.valid_to !== null))
    const after = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(after.data.prices[variantId]).toMatchObject({
      current_amount: 100,
      catalog_amount: 100,
      promotions: [],
      is_reduction: false,
    })
  })

  it("P6: a category rule follows the product's categories", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [[100, daysAgo(60), null]])
    const headers = await adminHeaders()
    const category = await api.post(
      "/admin/product-categories",
      { name: "Mugs", is_active: true },
      { headers }
    )
    const categoryId = category.data.product_category.id as string
    await createPromotion(headers, {
      code: "MUGS10",
      value: 10,
      target_rules: [{ attribute: "items.product.categories.id", operator: "in", values: [categoryId] }],
    })
    expect(await promotionRows(productId)).toEqual([])

    await api.post(
      `/admin/product-categories/${categoryId}/products`,
      { add: [productId] },
      { headers }
    )
    await settle()
    await waitFor(() => promotionRows(productId), (found) => found.length === 1)
    const response = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(response.data.prices[variantId]).toMatchObject({
      current_amount: 90,
      catalog_amount: 100,
      discount_percent: 10,
    })

    await api.post(
      `/admin/product-categories/${categoryId}/products`,
      { remove: [productId] },
      { headers }
    )
    await settle()
    await waitFor(() => promotionRows(productId), (found) => found.every((row) => row.valid_to !== null))
    const after = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(after.data.prices[variantId]).toMatchObject({ current_amount: 100, promotions: [] })
  })

  it("a new category promotion records only the products of its categories and collections", async () => {
    const inCategory = await createProduct()
    const inCollection = await createProduct()
    const outside = await createProduct()
    const headers = await adminHeaders()
    const category = await api.post("/admin/product-categories", { name: "Bowls", is_active: true }, { headers })
    const categoryId = category.data.product_category.id as string
    await api.post(`/admin/product-categories/${categoryId}/products`, { add: [inCategory.productId] }, { headers })
    const collection = await api.post("/admin/collections", { title: "Winter" }, { headers })
    const collectionId = collection.data.collection.id as string
    await api.post(`/admin/collections/${collectionId}/products`, { add: [inCollection.productId] }, { headers })
    await settle()

    const byCategory = await createPromotion(headers, {
      code: "BOWLS10",
      value: 10,
      target_rules: [{ attribute: "items.product.categories.id", operator: "in", values: [categoryId] }],
    })
    const byCollection = await createPromotion(headers, {
      code: "WINTER10",
      value: 10,
      target_rules: [{ attribute: "items.product.collection_id", operator: "eq", values: [collectionId] }],
    })
    await waitFor(() => promotionRows(inCategory.productId), (found) => found.length === 1)
    await waitFor(() => promotionRows(inCollection.productId), (found) => found.length === 1)
    expect((await promotionRows(inCategory.productId))[0]!.promotion_id).toBe(byCategory)
    expect((await promotionRows(inCollection.productId))[0]!.promotion_id).toBe(byCollection)
    expect(await promotionRows(outside.productId)).toEqual([])

    // The sync reads only the selected products.
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const selected = await loadSelectedProducts(query, [
      { attribute: "items.product.categories.id", values: [categoryId] },
      { attribute: "items.product.collection_id", values: [collectionId] },
    ])
    expect(selected.map((product) => product.id).sort()).toEqual(
      [inCategory.productId, inCollection.productId].sort()
    )
  })

  it("schedules the full sync from option reconcileSchedule", () => {
    expect(reconcileJobConfig.schedule).toBe("15 3 * * *")
  })

  it("records public codes only and lists every verdict for the admin", async () => {
    const { productId } = await createProduct()
    const headers = await adminHeaders()
    const group = await createCustomerGroupsWorkflow(container).run({
      input: { customersData: [{ name: "VIP" }] },
    })
    const auto = await createPromotion(headers, {
      code: "AUTO5",
      value: 5,
      target_rules: [productRule(productId)],
    })
    const publicCode = await createPromotion(headers, {
      code: "PUBLIC10",
      is_automatic: false,
      value: 10,
      target_rules: [productRule(productId)],
    })
    const secret = await createPromotion(headers, {
      code: "SECRET30",
      is_automatic: false,
      value: 30,
      target_rules: [productRule(productId)],
    })
    const vip = await createPromotion(headers, {
      code: "VIP15",
      value: 15,
      target_rules: [productRule(productId)],
      rules: [
        {
          attribute: "customer.groups.id",
          operator: "in",
          values: [group.result[0]!.id],
        },
      ],
    })
    await createPromotion(headers, { code: "DRAFT50", status: "draft", value: 50 })

    const rows = await waitFor(() => promotionRows(productId), (found) => found.length === 2)
    expect(rows.map((row) => row.promotion_id).sort()).toEqual([auto, publicCode].sort())

    const anonymous = await api.get("/admin/omnibus/promotions").catch(responseOf)
    expect(anonymous.status).toBe(401)
    const response = await api.get("/admin/omnibus/promotions", { headers })
    expect(response.data.enabled).toBe(true)
    expect(response.data.promotion_codes).toEqual(["PUBLIC10"])
    const verdicts = Object.fromEntries(
      response.data.promotions.map((promotion: { id: string; recorded: boolean; skip: string | null }) => [
        promotion.id,
        [promotion.recorded, promotion.skip],
      ])
    )
    expect(verdicts[auto]).toEqual([true, null])
    expect(verdicts[publicCode]).toEqual([true, null])
    expect(verdicts[vip]).toEqual([false, "cart_rules"])
    // A code promotionCodes does not list is not a candidate at all.
    expect(verdicts[secret]).toBeUndefined()
    expect(
      response.data.promotions.some((promotion: { code: string }) => promotion.code === "DRAFT50")
    ).toBe(false)
  })

  it("the report checks variants reduced by a promotion", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [
      [100, daysAgo(60), daysAgo(5)],
      [120, daysAgo(5), null],
    ])
    const headers = await adminHeaders()
    await createPromotion(headers, {
      code: "RAISED10",
      value: 10,
      target_rules: [productRule(productId)],
      starts_at: daysAgo(1),
    })
    await waitFor(() => promotionRows(productId), (found) => found.length === 1)
    const response = await api.get("/admin/omnibus/report", { headers })
    expect(response.data.issues).toEqual([
      expect.objectContaining({
        variant_id: variantId,
        current_amount: 108,
        regular_amount: 120,
        reference: { amount: 100, label: "full_window" },
      }),
    ])
  })

  it("P11: an order that uses up a campaign budget ends the rows of every promotion of the campaign", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [[100, daysAgo(60), null]])
    const headers = await adminHeaders()
    // A private code the history leaves out spends the budget in the order.
    const promotionId = await createPromotion(headers, {
      code: "PRIVATE25",
      is_automatic: false,
      value: 25,
      target_rules: [productRule(productId)],
      usage_limit: 1,
    })
    const promotions = container.resolve<IPromotionModuleService>(Modules.PROMOTION)
    const [promotion] = await promotions.listPromotions(
      { id: [promotionId] },
      { relations: ["campaign", "campaign.budget"] }
    )
    const campaignId = promotion!.campaign!.id
    // An automatic promotion of the same campaign, not in the order.
    await createPromotion(headers, {
      code: "SIBLING5",
      type: "fixed",
      value: 5,
      target_rules: [productRule(productId)],
      campaign_id: campaignId,
    })
    await waitFor(() => promotionRows(productId), (found) => found.length === 1)

    // Completing a cart counts the use without a promotion event.
    await promotions.updateCampaigns({ id: campaignId, budget: { used: 1 } })
    await settle()
    expect((await promotionRows(productId)).filter(isOpen)).toHaveLength(1)

    const order = await container.resolve<IOrderModuleService>(Modules.ORDER).createOrders({
      currency_code: "eur",
      items: [
        {
          title: "Ceramic mug",
          quantity: 1,
          unit_price: 100,
          variant_id: variantId,
          product_id: productId,
          adjustments: [{ code: "PRIVATE25", amount: 25, promotion_id: promotionId }],
        },
      ],
    })
    await container
      .resolve<IEventBusModuleService>(Modules.EVENT_BUS)
      .emit({ name: OrderWorkflowEvents.PLACED, data: { id: order.id } })
    await settle()
    await waitFor(() => promotionRows(productId), (found) => found.every((row) => !isOpen(row)))
    const response = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(response.data.prices[variantId]).toMatchObject({ current_amount: 100, promotions: [] })
  })

  it("P12: with option promotions off, the full sync ends every open row", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [[100, daysAgo(60), null]])
    const headers = await adminHeaders()
    await createPromotion(headers, { code: "OFF15", value: 15, target_rules: [productRule(productId)] })
    await waitFor(() => promotionRows(productId), (found) => found.length === 1)

    const service = omnibus(container)
    const options = await service.getOptions()
    const spy = jest
      .spyOn(service, "getOptions")
      .mockResolvedValue({ ...options, promotions: false })
    try {
      const result = await recordAllPromotions(container)
      expect(result.failed_batches).toBe(0)
      expect((await promotionRows(productId)).filter(isOpen)).toEqual([])
      const response = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
      expect(response.data.prices[variantId]).toMatchObject({ current_amount: 100, promotions: [] })
    } finally {
      spy.mockRestore()
    }

    // Back on, the next full sync opens the row again.
    await recordAllPromotions(container)
    expect((await promotionRows(productId)).filter(isOpen)).toHaveLength(1)
  })

  it("P13: a code promotion its metadata marks public counts like a listed code", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await seedHistory(container, variantId, [[100, daysAgo(60), null]])
    const headers = await adminHeaders()
    const promotionId = await createPromotion(headers, {
      code: "MARKED15",
      is_automatic: false,
      value: 15,
      target_rules: [productRule(productId)],
    })
    expect(await promotionRows(productId)).toEqual([])

    // What Medusa's metadata editor sends for the text "true".
    await api.post(
      `/admin/promotions/${promotionId}`,
      { metadata: { [PUBLIC_CODE_METADATA_KEY]: true } },
      { headers }
    )
    await settle()
    expect((await promotionRows(productId)).filter(isOpen)).toEqual([
      expect.objectContaining({ promotion_id: promotionId, value: 15 }),
    ])
    const response = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(response.data.prices[variantId]).toMatchObject({ current_amount: 85, discount_percent: 15 })
    // The full sync finds it too, and a value an API client stored as text.
    const textId = await createPromotion(headers, {
      code: "MARKEDTEXT",
      is_automatic: false,
      target_rules: [productRule(productId)],
    })
    await api.post(
      `/admin/promotions/${textId}`,
      { metadata: { [PUBLIC_CODE_METADATA_KEY]: "true" } },
      { headers }
    )
    const candidates = await listCandidatePromotionIds(queryOf(container), ["PUBLIC10"])
    expect(candidates).toEqual(expect.arrayContaining([promotionId, textId]))
  })

  it("runs one full sync at a time", async () => {
    const first = recordAll(container)
    const second = recordAll(container)
    expect(first.started).toBe(true)
    expect(second.started).toBe(false)
    expect(second.done).toBe(first.done)
    await first.done
    expect(recordAll(container).started).toBe(true)
  })
}
