import path from "path"

import {
  createApiKeysWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
  deletePriceListsWorkflow,
  updateProductVariantsWorkflow,
} from "@medusajs/medusa/core-flows"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import type { MedusaContainer } from "@medusajs/framework/types"

jest.setTimeout(120_000)

type HistoryPoint = { amount: number; valid_from: Date; valid_to: Date | null; source: string }

type OmnibusService = {
  listHistory: (input: {
    variant_ids: string[]
    currency_code: string
  }) => Promise<Record<string, HistoryPoint[]>>
  applyHistory: (input: Record<string, unknown>) => Promise<void>
}

function omnibus(container: MedusaContainer): OmnibusService {
  return container.resolve("omnibus") as OmnibusService
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 15_000
  let value = await read()
  while (!done(value)) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting, last value: ${JSON.stringify(value)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
    value = await read()
  }
  return value
}

function responseOf(error: { response: { status: number } }) {
  return error.response
}

async function historyOf(container: MedusaContainer, variantId: string) {
  const history = await omnibus(container).listHistory({
    variant_ids: [variantId],
    currency_code: "eur",
  })
  return history[variantId] ?? []
}

medusaIntegrationTestRunner({
  cwd: path.join(__dirname),
  testSuite: ({ api, getContainer, utils }) => {
    let container: MedusaContainer
    let publishableKey: string

    async function createMug(): Promise<string> {
      const { result: products } = await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              title: "Ceramic mug",
              status: "published",
              options: [{ title: "Size", values: ["One size"] }],
              variants: [
                {
                  title: "One size",
                  options: { Size: "One size" },
                  prices: [
                    { amount: 100, currency_code: "eur" },
                    { amount: 90, currency_code: "eur", min_quantity: 5 },
                    { amount: 120, currency_code: "usd" },
                  ],
                },
              ],
            },
          ],
        },
      })
      const id = products[0]!.variants[0]!.id
      // product.created and product-variant.created both sync this variant.
      await waitFor(() => historyOf(container, id), (rows) => rows.length === 1)
      await settle()
      return id
    }

    /**
     * Subscribers start their workflows after the emitting workflow ends.
     * Wait until nothing is running twice in a row.
     */
    async function settle() {
      for (let round = 0; round < 2; round += 1) {
        await utils.waitWorkflowExecutions()
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
    }

    beforeEach(async () => {
      container = getContainer()
      const { result: keys } = await createApiKeysWorkflow(container).run({
        input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "test" }] },
      })
      publishableKey = keys[0]!.token
    })

    afterEach(async () => {
      await settle()
    })

    it("records the base unit price when a product is created", async () => {
      const variantId = await createMug()
      const history = await historyOf(container, variantId)
      expect(history).toEqual([
        expect.objectContaining({ amount: 100, source: "base", valid_to: null }),
      ])
    })

    it("closes the old price and opens the new one when the variant price changes", async () => {
      const variantId = await createMug()
      await updateProductVariantsWorkflow(container).run({
        input: {
          product_variants: [{ id: variantId, prices: [{ amount: 80, currency_code: "eur" }] }],
        },
      })
      const history = await waitFor(
        () => historyOf(container, variantId),
        (rows) => rows.length === 2
      )
      expect(history[0]).toEqual(expect.objectContaining({ amount: 100 }))
      expect(history[0]?.valid_to).not.toBeNull()
      expect(history[1]).toEqual(expect.objectContaining({ amount: 80, valid_to: null }))
    })

    it("records a sale price list and closes it when the list is deleted", async () => {
      const variantId = await createMug()
      const { result: lists } = await createPriceListsWorkflow(container).run({
        input: {
          price_lists_data: [
            {
              title: "Spring sale",
              description: "Spring sale",
              status: "active",
              prices: [{ amount: 70, currency_code: "eur", variant_id: variantId }],
            },
          ],
        },
      })
      const withList = await waitFor(
        () => historyOf(container, variantId),
        (rows) => rows.some((row) => row.source === "price_list")
      )
      expect(withList.find((row) => row.source === "price_list")).toEqual(
        expect.objectContaining({ amount: 70, valid_to: null })
      )

      await deletePriceListsWorkflow(container).run({ input: { ids: [lists[0]!.id] } })
      const closed = await waitFor(
        () => historyOf(container, variantId),
        (rows) => rows.some((row) => row.source === "price_list" && row.valid_to !== null)
      )
      expect(closed.find((row) => row.source === "base")?.valid_to).toBeNull()
    })

    it("ignores a price list for a customer group", async () => {
      const variantId = await createMug()
      await createPriceListsWorkflow(container).run({
        input: {
          price_lists_data: [
            {
              title: "Members",
              description: "Members",
              status: "active",
              rules: { customer_group_id: ["cusgroup_members"] },
              prices: [{ amount: 50, currency_code: "eur", variant_id: variantId }],
            },
          ],
        },
      })
      await settle()
      const history = await historyOf(container, variantId)
      expect(history.some((row) => row.source === "price_list")).toBe(false)
    })

    describe("GET /store/omnibus/prices", () => {
      async function seed(entries: Array<[number, string, string | null]>) {
        await omnibus(container).applyHistory({
          now: entries[0]![1],
          writes: [],
          close_variant_ids: [],
          close_price_list_ids: [],
          retain_price_lists: [],
          close_base: [],
        })
        for (const [amount, from] of entries) {
          await omnibus(container).applyHistory({
            now: from,
            writes: [
              {
                variant_id: "variant_seeded",
                price_set_id: "pset_seeded",
                currency_code: "eur",
                amount,
                source: "base",
                price_list_id: null,
                valid_from: from,
                valid_to: null,
              },
            ],
            close_variant_ids: [],
            close_price_list_ids: [],
            retain_price_lists: [],
            close_base: [],
          })
        }
      }

      function get(query: string) {
        return api.get(`/store/omnibus/prices?${query}`, {
          headers: { "x-publishable-api-key": publishableKey },
        })
      }

      it("S3: returns the 30-day reference for the current step", async () => {
        const recent = Date.now() - 2 * 24 * 60 * 60 * 1000
        await seed([
          [100, new Date(recent - 60 * 24 * 60 * 60 * 1000).toISOString(), null],
          [80, new Date(recent).toISOString(), null],
        ])
        const response = await get("variant_ids=variant_seeded,variant_unknown&currency_code=EUR")
        expect(response.status).toBe(200)
        expect(response.data).toEqual({
          currency_code: "eur",
          prices: {
            variant_seeded: {
              current_amount: 80,
              as_of: new Date(recent).toISOString(),
              reference: { amount: 100, label: "30d" },
            },
            variant_unknown: { current_amount: null, as_of: null, reference: null },
          },
        })
      })

      it("S5: labels a short offering since_launch", async () => {
        const day = 24 * 60 * 60 * 1000
        await seed([
          [100, new Date(Date.now() - 10 * day).toISOString(), null],
          [80, new Date(Date.now() - 3 * day).toISOString(), null],
        ])
        const response = await get("variant_ids=variant_seeded&currency_code=eur")
        expect(response.data.prices.variant_seeded.reference).toEqual({
          amount: 100,
          label: "since_launch",
        })
      })

      it("rejects a request without a currency or with too many variants", async () => {
        const missing = await get("variant_ids=variant_seeded").catch(responseOf)
        expect(missing.status).toBe(400)
        const ids = Array.from({ length: 101 }, (_, index) => `variant_${index}`).join(",")
        const tooMany = await get(`variant_ids=${ids}&currency_code=eur`).catch(responseOf)
        expect(tooMany.status).toBe(400)
      })

      it("requires a publishable API key", async () => {
        const response = await api
          .get("/store/omnibus/prices?variant_ids=a&currency_code=eur")
          .catch(responseOf)
        expect(response.status).toBe(400)
      })
    })
  },
})
