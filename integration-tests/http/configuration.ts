import {
  createProductsWorkflow,
  createProductTagsWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows"
import type { MedusaSuiteOptions } from "@medusajs/test-utils"
import type { IEventBusModuleService, MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

import { OmnibusEvents } from "../../src/modules/omnibus"
import { recordAll } from "../../src/utils/record-all"
import { recordPriceHistoryWorkflow } from "../../src/workflows/record-price-history"
import { historyOf, isOpen, omnibus, type Shop } from "./fixtures"

/**
 * Tests of the event and the product exclusions (`excludeProductTags:
 * ["no-omnibus"]`, `excludeGiftCards: true` in `medusa-config.ts`). They
 * run in the suite of `omnibus.spec.ts`, like the promotion tests.
 */
export function configurationTests({ api }: MedusaSuiteOptions, shop: Shop) {
  const { settle, createProduct, createSaleList, adminHeaders, storePrices } = shop
  let container: MedusaContainer

  beforeEach(() => {
    container = shop.container
  })

  async function openPromotionRows(productId: string) {
    const history = await omnibus(container).listPromotionHistory({ product_ids: [productId] })
    return (history[productId] ?? []).filter(isOpen)
  }

  it("S38: emits omnibus.prices.updated with the products whose history changed", async () => {
    const eventBus = container.resolve<IEventBusModuleService>(Modules.EVENT_BUS)
    const emit = jest.spyOn(eventBus, "emit")
    const updates = () =>
      emit.mock.calls
        .flatMap(([message]) => [message].flat())
        .filter((message) => message.name === OmnibusEvents.PRICES_UPDATED)
    try {
      const { productId, variantIds } = await createProduct()
      expect(updates()).toContainEqual(
        expect.objectContaining({ data: { product_ids: [productId] } })
      )

      // A sync that changes nothing emits nothing.
      emit.mockClear()
      await recordPriceHistoryWorkflow(container).run({ input: { variant_ids: variantIds } })
      expect(updates()).toEqual([])

      await createSaleList([{ variant_id: variantIds[0]!, amount: 70 }])
      await settle()
      expect(updates()).toEqual([expect.objectContaining({ data: { product_ids: [productId] } })])
    } finally {
      emit.mockRestore()
    }
  })

  it("S36: a product tagged no-omnibus loses its history and leaves the store route, and gets it back without the tag", async () => {
    const { productId, variantIds } = await createProduct()
    const variantId = variantIds[0]!
    await createSaleList([{ variant_id: variantId, amount: 70 }])
    const headers = await adminHeaders()
    await api.post(
      "/admin/promotions",
      {
        code: "TAGGED10",
        type: "standard",
        status: "active",
        is_automatic: true,
        application_method: {
          type: "percentage",
          target_type: "items",
          allocation: "each",
          max_quantity: 10,
          value: 10,
          target_rules: [{ attribute: "items.product.id", operator: "in", values: [productId] }],
        },
      },
      { headers }
    )
    await settle()
    expect((await historyOf(container, variantId)).filter(isOpen)).toHaveLength(2)
    expect(await openPromotionRows(productId)).toHaveLength(1)

    const {
      result: [tag],
    } = await createProductTagsWorkflow(container).run({
      input: { product_tags: [{ value: "no-omnibus" }] },
    })
    await updateProductsWorkflow(container).run({
      input: { products: [{ id: productId, tag_ids: [tag!.id] }] },
    })
    await settle()

    expect((await historyOf(container, variantId)).filter(isOpen)).toEqual([])
    expect(await openPromotionRows(productId)).toEqual([])
    const store = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(store.data.prices).toEqual({})
    const admin = await api.get(`/admin/omnibus/products/${productId}`, { headers })
    expect(admin.data).toMatchObject({ excluded: true, variants: [{ id: variantId, prices: [] }] })

    // The full sync keeps it out.
    await recordAll(container).done
    expect((await historyOf(container, variantId)).filter(isOpen)).toEqual([])
    expect(await openPromotionRows(productId)).toEqual([])

    // Without the tag, the base and sale prices and the promotion come back at once.
    await updateProductsWorkflow(container).run({
      input: { products: [{ id: productId, tag_ids: [] }] },
    })
    await settle()
    expect(
      (await historyOf(container, variantId)).filter(isOpen).map((row) => [row.source, row.amount])
    ).toEqual(expect.arrayContaining([["base", 100], ["sale", 70]]))
    expect(await openPromotionRows(productId)).toHaveLength(1)
    const back = await storePrices(`variant_ids=${variantId}&currency_code=eur`)
    expect(back.data.prices[variantId]).toMatchObject({ catalog_amount: 70, current_amount: 63 })
  })

  it("S37: a gift card gets no history", async () => {
    const { result } = await createProductsWorkflow(container).run({
      input: {
        products: [
          {
            title: "Gift card",
            is_giftcard: true,
            status: "published",
            sales_channels: [{ id: shop.salesChannelId }],
            options: [{ title: "Value", values: ["50"] }],
            variants: [
              {
                title: "50",
                options: { Value: "50" },
                prices: [{ amount: 50, currency_code: "eur" }],
              },
            ],
          },
        ],
      },
    })
    await settle()
    const variantId = result[0]!.variants[0]!.id
    expect(await historyOf(container, variantId)).toEqual([])
    const headers = await adminHeaders()
    const admin = await api.get(`/admin/omnibus/products/${result[0]!.id}`, { headers })
    expect(admin.data.excluded).toBe(true)
  })
}
