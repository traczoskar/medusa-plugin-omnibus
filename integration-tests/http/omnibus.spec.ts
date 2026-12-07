import path from "path"

import {
  createApiKeysWorkflow,
  createCustomerGroupsWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  deletePriceListsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  updatePriceListPricesWorkflow,
  updateProductsWorkflow,
  updateProductVariantsWorkflow,
} from "@medusajs/medusa/core-flows"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import type {
  ILockingModule,
  IPricingModuleService,
  IUserModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils"

import type { HistoryPoint } from "../../src/lib/types"
import { OMNIBUS_MODULE } from "../../src/modules/omnibus"
import type OmnibusModuleService from "../../src/modules/omnibus/service"
import omnibusReconcileJob from "../../src/jobs/medusa-plugin-omnibus-reconcile"
import { recordAllPrices } from "../../src/utils/record-all-prices"
import { recordPriceHistoryWorkflow } from "../../src/workflows"

jest.setTimeout(120_000)

const DAY = 24 * 60 * 60 * 1000

function omnibus(container: MedusaContainer): OmnibusModuleService {
  return container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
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

async function historyOf(container: MedusaContainer, variantId: string): Promise<HistoryPoint[]> {
  const history = await omnibus(container).listHistory({
    variant_ids: [variantId],
    currency_code: "eur",
  })
  return history[variantId] ?? []
}

const isOpen = (row: HistoryPoint) => row.valid_to === null

/**
 * Sets a variant's EUR unit price straight in the Pricing module. No workflow
 * runs, so no event starts a sync.
 */
async function setEurPrice(container: MedusaContainer, variantId: string, amount: number) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "variant",
    fields: ["price_set.id"],
    filters: { id: variantId },
  })
  const priceSetId = (data[0] as { price_set: { id: string } }).price_set.id
  await container.resolve<IPricingModuleService>(Modules.PRICING).updatePriceSets(priceSetId, {
    prices: [
      { amount, currency_code: "eur" },
      { amount: 90, currency_code: "eur", min_quantity: 5 },
      { amount: 120, currency_code: "usd" },
    ],
  })
}

medusaIntegrationTestRunner({
  cwd: path.join(__dirname),
  testSuite: ({ api, getContainer, utils }) => {
    let container: MedusaContainer
    let salesChannelId: string
    let publishableKey: string
    let productCount = 0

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

    type ProductSetup = {
      status?: "published" | "draft"
      inChannel?: boolean
      sizes?: string[]
      /** An extra EUR price that applies only in this region. */
      regionPrice?: { region_id: string; amount: number }
    }

    /** A product with one variant per size, each priced 100 EUR, 120 USD and 90 EUR from 5 units. */
    async function createProduct(setup: ProductSetup = {}) {
      const sizes = setup.sizes ?? ["One size"]
      productCount += 1
      const { result: products } = await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              title: `Ceramic mug ${productCount}`,
              status: setup.status ?? "published",
              sales_channels: setup.inChannel === false ? [] : [{ id: salesChannelId }],
              options: [{ title: "Size", values: sizes }],
              variants: sizes.map((size) => ({
                title: size,
                options: { Size: size },
                prices: [
                  { amount: 100, currency_code: "eur" },
                  { amount: 90, currency_code: "eur", min_quantity: 5 },
                  { amount: 120, currency_code: "usd" },
                  ...(setup.regionPrice
                    ? [
                        {
                          amount: setup.regionPrice.amount,
                          currency_code: "eur",
                          rules: { region_id: setup.regionPrice.region_id },
                        },
                      ]
                    : []),
                ],
              })),
            },
          ],
        },
      })
      const product = products[0]!
      const variantIds = product.variants.map((variant) => variant.id)
      for (const id of variantIds) {
        await waitFor(() => historyOf(container, id), (rows) => rows.length === 1)
      }
      await settle()
      return { productId: product.id, variantIds }
    }

    async function createMug(setup: ProductSetup = {}): Promise<string> {
      const { variantIds } = await createProduct(setup)
      return variantIds[0]!
    }

    async function createSaleList(
      prices: Array<{ variant_id: string; amount: number }>,
      rules?: Record<string, string[]>
    ) {
      const { result: lists } = await createPriceListsWorkflow(container).run({
        input: {
          price_lists_data: [
            {
              title: "Spring sale",
              description: "Spring sale",
              status: "active",
              ...(rules ? { rules } : {}),
              prices: prices.map((price) => ({ ...price, currency_code: "eur" })),
            },
          ],
        },
      })
      return lists[0]!.id
    }

    /** Headers of a signed-in admin user. */
    async function adminHeaders() {
      const user = await container
        .resolve<IUserModuleService>(Modules.USER)
        .createUsers({ email: `admin-${Date.now()}@example.com` })
      const token = generateJwtToken(
        {
          actor_id: user.id,
          actor_type: "user",
          auth_identity_id: "authid_test",
          app_metadata: { user_id: user.id },
        },
        { secret: "integration-tests", expiresIn: "1h" }
      )
      return { authorization: `Bearer ${token}` }
    }

    beforeEach(async () => {
      container = getContainer()
      const { result: channels } = await createSalesChannelsWorkflow(container).run({
        input: { salesChannelsData: [{ name: "Webshop" }] },
      })
      salesChannelId = channels[0]!.id
      const { result: keys } = await createApiKeysWorkflow(container).run({
        input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "test" }] },
      })
      publishableKey = keys[0]!.token
      await linkSalesChannelsToApiKeyWorkflow(container).run({
        input: { id: keys[0]!.id, add: [salesChannelId] },
      })
    })

    afterEach(async () => {
      await settle()
    })

    it("records the base unit price when a product is created", async () => {
      const variantId = await createMug()
      expect(await historyOf(container, variantId)).toEqual([
        expect.objectContaining({ amount: 100, source: "base", valid_to: null }),
      ])
    })

    it("ends the old price and opens the new one when the variant price changes", async () => {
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

    it("S10: records a sale price list and ends it when the list is deleted", async () => {
      const variantId = await createMug()
      const listId = await createSaleList([{ variant_id: variantId, amount: 70 }])
      const withList = await waitFor(
        () => historyOf(container, variantId),
        (rows) => rows.some((row) => row.source === "sale")
      )
      expect(withList.find((row) => row.source === "sale")).toEqual(
        expect.objectContaining({ amount: 70, valid_to: null })
      )

      await deletePriceListsWorkflow(container).run({ input: { ids: [listId] } })
      const ended = await waitFor(
        () => historyOf(container, variantId),
        (rows) => rows.some((row) => row.source === "sale" && !isOpen(row))
      )
      expect(ended.filter(isOpen)).toEqual([expect.objectContaining({ source: "base" })])
    })

    it("S11: skips a price list limited to a customer group", async () => {
      const variantId = await createMug()
      const { result: groups } = await createCustomerGroupsWorkflow(container).run({
        input: { customersData: [{ name: "Members" }] },
      })
      await createSaleList([{ variant_id: variantId, amount: 50 }], {
        "customer.groups.id": [groups[0]!.id],
      })
      await settle()
      const history = await historyOf(container, variantId)
      expect(history.map((row) => row.source)).toEqual(["base"])
    })

    it("S24: records again only the variants whose list prices changed", async () => {
      const { variantIds } = await createProduct({ sizes: ["S", "M"] })
      const [small, medium] = variantIds as [string, string]
      const listId = await createSaleList([
        { variant_id: small, amount: 70 },
        { variant_id: medium, amount: 70 },
      ])
      for (const id of variantIds) {
        await waitFor(
          () => historyOf(container, id),
          (rows) => rows.some((row) => row.source === "sale")
        )
      }
      await settle()

      // Remove the small size's list row behind the plugin's back. A sync of
      // the whole list would record it again; a scoped sync leaves it alone.
      const service = omnibus(container)
      const smallRows = await service.listOmnibusPriceEntries({
        variant_id: small,
        price_list_id: listId,
      })
      await service.softDeleteOmnibusPriceEntries(smallRows.map((row) => row.id))

      const query = container.resolve(ContainerRegistrationKeys.QUERY)
      const { data: variants } = await query.graph({
        entity: "product_variant",
        fields: ["id", "price_set.id"],
        filters: { id: medium },
      })
      const priceSetId = (variants[0] as { price_set: { id: string } }).price_set.id
      const { data: lists } = await query.graph({
        entity: "price_list",
        fields: ["id", "prices.id", "prices.price_set_id"],
        filters: { id: listId },
      })
      const listPrices = (lists[0] as { prices: Array<{ id: string; price_set_id: string }> })
        .prices
      const mediumPrice = listPrices.find((price) => price.price_set_id === priceSetId)!
      await updatePriceListPricesWorkflow(container).run({
        input: {
          data: [
            {
              id: listId,
              prices: [
                { id: mediumPrice.id, amount: 60, currency_code: "eur", variant_id: medium },
              ],
            },
          ],
        },
      })

      await waitFor(
        () => historyOf(container, medium),
        (rows) => rows.some((row) => row.source === "sale" && row.amount === 60 && isOpen(row))
      )
      await settle()
      const history = await historyOf(container, small)
      expect(history.map((row) => row.source)).toEqual(["base"])
    })

    it("S25: ends the history of a variant removed through a product update", async () => {
      const { productId, variantIds } = await createProduct({ sizes: ["S", "M"] })
      const [small, medium] = variantIds as [string, string]
      await updateProductsWorkflow(container).run({
        input: { selector: { id: productId }, update: { variants: [{ id: medium }] } },
      })
      const history = await waitFor(
        () => historyOf(container, small),
        (rows) => rows.every((row) => !isOpen(row))
      )
      expect(history).toEqual([expect.objectContaining({ amount: 100, source: "base" })])
      expect((await historyOf(container, medium)).filter(isOpen)).toHaveLength(1)
    })

    it("S16: reads the prices only once it holds the scope's lock", async () => {
      const variantId = await createMug()
      const locking = container.resolve<ILockingModule>(Modules.LOCKING)
      const key = `medusa-plugin-omnibus:variant:${variantId}`
      let run!: ReturnType<ReturnType<typeof recordPriceHistoryWorkflow>["run"]>
      // The sync starts while the test holds the lock and changes the price.
      await locking.execute(key, async () => {
        run = recordPriceHistoryWorkflow(container).run({ input: { variant_ids: [variantId] } })
        await new Promise((resolve) => setTimeout(resolve, 500))
        await setEurPrice(container, variantId, 80)
      })

      const { result } = await run
      expect(result).toEqual({ dropped: 0, ended: 1, extended: 0, created: 1 })
      expect((await historyOf(container, variantId)).filter(isOpen)).toEqual([
        expect.objectContaining({ amount: 80 }),
      ])
    })

    it("S32: a burst of syncs all finish and leave one open row per key", async () => {
      // medusa-config.ts makes the Postgres provider the default one.
      const locking = container.resolve<ILockingModule>(Modules.LOCKING)
      expect((locking as unknown as { defaultProviderId: string }).defaultProviderId).toContain(
        "postgres"
      )
      const { productId, variantIds } = await createProduct({ sizes: ["S", "M", "L"] })
      for (const id of variantIds) await setEurPrice(container, id, 80)
      const inputs = Array.from({ length: 15 }, (_, index) =>
        index % 3 === 0
          ? { product_ids: [productId] }
          : { variant_ids: index % 3 === 1 ? variantIds : [variantIds[index % variantIds.length]!] }
      )
      const runs = await Promise.all(
        inputs.map((input) => recordPriceHistoryWorkflow(container).run({ input }))
      )
      expect(runs.reduce((sum, run) => sum + run.result.created, 0)).toBe(variantIds.length)
      for (const id of variantIds) {
        expect((await historyOf(container, id)).filter(isOpen)).toEqual([
          expect.objectContaining({ amount: 80 }),
        ])
      }
    })

    describe("full sync", () => {
      /** Small batches, so a few records take several pages. */
      const SMALL_BATCHES = { variants: 2, price_lists: 1 }

      it("S17: records the prices that changed without an event, page by page", async () => {
        const mugs = [await createMug(), await createMug(), await createMug()]
        await createSaleList([{ variant_id: mugs[0]!, amount: 70 }])
        await createSaleList([{ variant_id: mugs[1]!, amount: 75 }])
        await setEurPrice(container, mugs[2]!, 80)
        expect((await historyOf(container, mugs[2]!)).filter(isOpen)[0]!.amount).toBe(100)

        const result = await recordAllPrices(container, SMALL_BATCHES).done

        // Only the changed price is recorded again.
        expect(result).toEqual({
          variants: 3,
          price_lists: 2,
          changes: { dropped: 0, ended: 1, extended: 0, created: 1 },
          failed_batches: 0,
        })
        const history = await historyOf(container, mugs[2]!)
        expect(history.map((row) => [row.amount, isOpen(row)])).toEqual([
          [100, false],
          [80, true],
        ])
        // What did not change is not recorded again.
        for (const id of mugs.slice(0, 2)) {
          expect((await historyOf(container, id)).every(isOpen)).toBe(true)
        }
      })

      it("S34: closes the history of a variant and a price list that no longer exist", async () => {
        const mug = await createMug()
        // Rows of records deleted while the plugin missed the events.
        await omnibus(container).createOmnibusPriceEntries([
          {
            variant_id: "variant_gone",
            product_id: "prod_gone",
            currency_code: "eur",
            price_list_id: null,
            region_id: null,
            amount: 50,
            source: "base",
            valid_from: new Date(Date.now() - DAY),
            valid_to: null,
          },
          {
            variant_id: mug,
            product_id: "prod_any",
            currency_code: "eur",
            price_list_id: "plist_gone",
            region_id: null,
            amount: 40,
            source: "sale",
            valid_from: new Date(Date.now() - DAY),
            valid_to: null,
          },
        ])

        const result = await recordAllPrices(container, SMALL_BATCHES).done

        expect(result).toMatchObject({
          variants: 2,
          price_lists: 1,
          changes: { ended: 2, created: 0 },
          failed_batches: 0,
        })
        expect((await historyOf(container, "variant_gone")).some(isOpen)).toBe(false)
        const history = await historyOf(container, mug)
        expect(history.filter(isOpen).map((row) => row.amount)).toEqual([100])
        expect(await omnibus(container).listOpenHistoryIds()).toEqual({
          variant_ids: [mug],
          price_list_ids: [],
        })
      })

      it("the daily job runs a full sync", async () => {
        const mug = await createMug()
        await setEurPrice(container, mug, 85)
        await omnibusReconcileJob(container)
        expect((await historyOf(container, mug)).filter(isOpen).map((row) => row.amount)).toEqual([85])
      })

      it("POST /admin/omnibus/reconcile starts a full sync for an admin only", async () => {
        const mug = await createMug()
        await setEurPrice(container, mug, 65)

        const anonymous = await api.post("/admin/omnibus/reconcile", {}).catch(responseOf)
        expect(anonymous.status).toBe(401)

        const response = await api.post(
          "/admin/omnibus/reconcile",
          {},
          { headers: await adminHeaders() }
        )
        expect(response.status).toBe(202)
        expect(["started", "already_running"]).toContain(response.data.status)
        await waitFor(
          () => historyOf(container, mug),
          (rows) => rows.some((row) => isOpen(row) && row.amount === 65)
        )
        await settle()
      })
    })

    describe("GET /store/omnibus/prices", () => {
      /** Replaces the recorded history of a variant with the given base rows. */
      async function seed(variantId: string, rows: Array<[number, Date, Date | null]>) {
        const service = omnibus(container)
        const existing = await service.listOmnibusPriceEntries({ variant_id: variantId })
        await service.softDeleteOmnibusPriceEntries(existing.map((row) => row.id))
        await service.createOmnibusPriceEntries(
          rows.map(([amount, from, to]) => ({
            variant_id: variantId,
            product_id: existing[0]!.product_id,
            region_id: null,
            currency_code: "eur",
            price_list_id: null,
            source: "base" as const,
            amount,
            valid_from: from,
            valid_to: to,
          }))
        )
      }

      function get(query: string, key: string | null = publishableKey) {
        return api.get(`/store/omnibus/prices?${query}`, {
          headers: key ? { "x-publishable-api-key": key } : {},
        })
      }

      it("returns the full-window reference for the current step", async () => {
        const variantId = await createMug()
        const reduced = new Date(Date.now() - 2 * DAY)
        await seed(variantId, [
          [100, new Date(reduced.getTime() - 60 * DAY), reduced],
          [80, reduced, null],
        ])
        const response = await get(`variant_ids=${variantId}&currency_code=EUR`)
        expect(response.status).toBe(200)
        expect(response.data).toEqual({
          currency_code: "eur",
          prices: {
            [variantId]: {
              current_amount: 80,
              as_of: reduced.toISOString(),
              reference: { amount: 100, label: "full_window" },
            },
          },
        })
      })

      it("S4: cites the step before each reduction", async () => {
        const variantId = await createMug()
        const first = new Date(Date.now() - 10 * DAY)
        const second = new Date(Date.now() - 2 * DAY)
        await seed(variantId, [
          [100, new Date(first.getTime() - 60 * DAY), first],
          [90, first, second],
          [80, second, null],
        ])
        const current = await get(`variant_ids=${variantId}&currency_code=eur`)
        expect(current.data.prices[variantId]).toEqual({
          current_amount: 80,
          as_of: second.toISOString(),
          reference: { amount: 90, label: "full_window" },
        })
        const earlier = await get(
          `variant_ids=${variantId}&currency_code=eur&as_of=${first.toISOString()}`
        )
        expect(earlier.data.prices[variantId].reference).toEqual({ amount: 100, label: "full_window" })
      })

      it("finds the reference of a price that has not changed for a long time", async () => {
        const variantId = await createMug()
        const raised = new Date(Date.now() - 300 * DAY)
        await seed(variantId, [
          [120, new Date(raised.getTime() - 200 * DAY), raised],
          [100, raised, null],
        ])
        const response = await get(`variant_ids=${variantId}&currency_code=eur`)
        expect(response.data.prices[variantId]).toEqual({
          current_amount: 100,
          as_of: raised.toISOString(),
          reference: { amount: 120, label: "full_window" },
        })
      })

      it("S8, S20: records a scheduled sale with its dates and serves its reference", async () => {
        const variantId = await createMug()
        const hour = 60 * 60 * 1000
        const created = Date.now()
        const runningEnds = new Date(created + 2 * DAY)
        const nextStarts = new Date(created + 3 * DAY)
        const nextEnds = new Date(created + 5 * DAY)
        const { result: lists } = await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              {
                title: "Started yesterday",
                description: "Started yesterday",
                status: "active",
                starts_at: new Date(created - DAY).toISOString(),
                ends_at: runningEnds.toISOString(),
                prices: [{ variant_id: variantId, amount: 70, currency_code: "eur" }],
              },
              {
                title: "Next week",
                description: "Next week",
                status: "active",
                starts_at: nextStarts.toISOString(),
                ends_at: nextEnds.toISOString(),
                prices: [{ variant_id: variantId, amount: 60, currency_code: "eur" }],
              },
            ],
          },
        })
        const [running, next] = lists as [{ id: string }, { id: string }]
        await waitFor(
          () => historyOf(container, variantId),
          (rows) => rows.filter((row) => row.source === "sale").length === 2
        )
        await settle()

        const entries = await omnibus(container).listOmnibusPriceEntries({ variant_id: variantId })
        const rowOf = (listId: string) => entries.find((entry) => entry.price_list_id === listId)!
        // A start in the past becomes the sync time; a future start is kept.
        expect(new Date(rowOf(running.id).valid_from).getTime()).toBeGreaterThanOrEqual(created - hour)
        expect(new Date(rowOf(running.id).valid_to!).toISOString()).toBe(runningEnds.toISOString())
        expect(new Date(rowOf(next.id).valid_from).toISOString()).toBe(nextStarts.toISOString())
        expect(new Date(rowOf(next.id).valid_to!).toISOString()).toBe(nextEnds.toISOString())

        const now = await get(`variant_ids=${variantId}&currency_code=eur`)
        expect(now.data.prices[variantId]).toMatchObject({
          current_amount: 70,
          reference: { amount: 100, label: "partial_window" },
        })
        const atNext = await get(
          `variant_ids=${variantId}&currency_code=eur&as_of=${nextStarts.toISOString()}`
        )
        expect(atNext.data.prices[variantId]).toMatchObject({
          current_amount: 70,
          as_of: nextStarts.toISOString(),
          reference: { amount: 70, label: "partial_window" },
        })
      })

      it("labels a history shorter than the window partial_window", async () => {
        const variantId = await createMug()
        const reduced = new Date(Date.now() - 3 * DAY)
        await seed(variantId, [
          [100, new Date(Date.now() - 10 * DAY), reduced],
          [80, reduced, null],
        ])
        const response = await get(`variant_ids=${variantId}&currency_code=eur`)
        expect(response.data.prices[variantId].reference).toEqual({
          amount: 100,
          label: "partial_window",
        })
      })

      it("S27: returns the region price when the storefront passes its region", async () => {
        const { result: regions } = await createRegionsWorkflow(container).run({
          input: { regions: [{ name: "Poland", currency_code: "eur", countries: ["pl"] }] },
        })
        const regionId = regions[0]!.id
        const variantId = await createMug({ regionPrice: { region_id: regionId, amount: 95 } })
        const recorded = await omnibus(container).listHistory({
          variant_ids: [variantId],
          currency_code: "eur",
          region_id: regionId,
        })
        // Both rows start in the same sync, so their order is not defined.
        expect(recorded[variantId]!.map((row) => [row.amount, row.region_id]).sort()).toEqual([
          [100, null],
          [95, regionId],
        ].sort())

        const inRegion = await get(`variant_ids=${variantId}&currency_code=eur&region_id=${regionId}`)
        expect(inRegion.data.prices[variantId].current_amount).toBe(95)
        const everywhere = await get(`variant_ids=${variantId}&currency_code=eur`)
        expect(everywhere.data.prices[variantId].current_amount).toBe(100)
      })

      it("S26: leaves out unknown variants and variants the storefront may not see", async () => {
        const visible = await createMug()
        const draft = await createMug({ status: "draft" })
        const elsewhere = await createMug({ inChannel: false })
        const ids = [visible, draft, elsewhere, "variant_unknown"].join(",")
        const response = await get(`variant_ids=${ids}&currency_code=eur`)
        expect(Object.keys(response.data.prices)).toEqual([visible])
        expect(response.data.prices[visible]).toEqual(
          expect.objectContaining({ current_amount: 100, reference: null })
        )
      })

      it("rejects a publishable key without a sales channel", async () => {
        const { result: keys } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Bare", type: "publishable", created_by: "test" }] },
        })
        const response = await get("variant_ids=a&currency_code=eur", keys[0]!.token).catch(
          responseOf
        )
        expect(response.status).toBe(400)
      })

      it("rejects a request without a currency or with too many variants", async () => {
        const missing = await get("variant_ids=a").catch(responseOf)
        expect(missing.status).toBe(400)
        const ids = Array.from({ length: 101 }, (_, index) => `variant_${index}`).join(",")
        const tooMany = await get(`variant_ids=${ids}&currency_code=eur`).catch(responseOf)
        expect(tooMany.status).toBe(400)
      })

      it("requires a publishable API key", async () => {
        const response = await get("variant_ids=a&currency_code=eur", null).catch(responseOf)
        expect(response.status).toBe(400)
      })
    })

    describe("admin routes", () => {
      type SeedRow = {
        amount: number
        from: Date
        to: Date | null
        source?: "base" | "sale"
      }

      /** Replaces the recorded EUR history of a variant with the given rows. */
      async function seed(variantId: string, rows: SeedRow[]) {
        const service = omnibus(container)
        const existing = await service.listOmnibusPriceEntries({ variant_id: variantId })
        await service.softDeleteOmnibusPriceEntries(existing.map((row) => row.id))
        await service.createOmnibusPriceEntries(
          rows.map((row) => ({
            variant_id: variantId,
            product_id: existing[0]!.product_id,
            region_id: null,
            currency_code: "eur",
            price_list_id: row.source === "sale" ? "plist_seeded" : null,
            source: row.source ?? "base",
            amount: row.amount,
            valid_from: row.from,
            valid_to: row.to,
          }))
        )
      }

      const daysAgo = (days: number) => new Date(Date.now() - days * DAY)

      it("GET /admin/omnibus/products/:id shows every variant per currency", async () => {
        const { productId, variantIds } = await createProduct({ sizes: ["S", "M"] })
        const [small, medium] = variantIds as [string, string]
        await createSaleList([{ variant_id: small, amount: 80 }])
        await waitFor(
          () => historyOf(container, small),
          (rows) => rows.some((row) => isOpen(row) && row.source === "sale")
        )
        await settle()

        const anonymous = await api.get(`/admin/omnibus/products/${productId}`).catch(responseOf)
        expect(anonymous.status).toBe(401)
        const headers = await adminHeaders()
        const missing = await api
          .get("/admin/omnibus/products/prod_missing", { headers })
          .catch(responseOf)
        expect(missing.status).toBe(404)

        const response = await api.get(`/admin/omnibus/products/${productId}`, { headers })
        expect(response.status).toBe(200)
        expect(response.data.window_days).toBe(30)
        const byId = Object.fromEntries(
          response.data.variants.map((variant: { id: string }) => [variant.id, variant])
        )
        // The test app tracks EUR only.
        expect(byId[small].prices.map((price: { currency_code: string }) => price.currency_code)).toEqual([
          "eur",
        ])
        expect(byId[small].prices[0]).toMatchObject({
          current_amount: 80,
          regular_amount: 100,
          on_sale: true,
          reference: { amount: 100, label: "partial_window" },
          issue: null,
        })
        expect(byId[medium].prices[0]).toMatchObject({
          current_amount: 100,
          regular_amount: 100,
          on_sale: false,
          issue: null,
        })
        expect(byId[small].prices[0].steps.at(-1)).toMatchObject({ amount: 80, to: null })
      })

      it("GET /admin/omnibus/report lists sales whose regular price is above the reference", async () => {
        const inflated = await createMug()
        const honest = await createMug()
        await seed(inflated, [
          { amount: 100, from: daysAgo(60), to: daysAgo(5) },
          { amount: 120, from: daysAgo(5), to: null },
          { amount: 90, from: daysAgo(1), to: null, source: "sale" },
        ])
        await seed(honest, [
          { amount: 100, from: daysAgo(60), to: null },
          { amount: 90, from: daysAgo(1), to: null, source: "sale" },
        ])
        const headers = await adminHeaders()

        const anonymous = await api.get("/admin/omnibus/report").catch(responseOf)
        expect(anonymous.status).toBe(401)

        const response = await api.get("/admin/omnibus/report", { headers })
        expect(response.status).toBe(200)
        expect(response.data.checked).toBe(2)
        expect(response.data.issues).toEqual([
          expect.objectContaining({
            variant_id: inflated,
            currency_code: "eur",
            current_amount: 90,
            regular_amount: 120,
            reference: { amount: 100, label: "full_window" },
            product_title: expect.stringContaining("Ceramic mug"),
          }),
        ])

        const usd = await api.get("/admin/omnibus/report?currency_code=USD", { headers })
        expect(usd.data).toEqual({ checked: 0, issues: [] })
        const invalid = await api
          .get("/admin/omnibus/report?currency_code=euro", { headers })
          .catch(responseOf)
        expect(invalid.status).toBe(400)
      })
    })
  },
})
