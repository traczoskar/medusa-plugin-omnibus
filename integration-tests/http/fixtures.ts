import {
  createApiKeysWorkflow,
  createPriceListsWorkflow,
  createProductsWorkflow,
  createSalesChannelsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
} from "@medusajs/medusa/core-flows"
import type {
  IPricingModuleService,
  IUserModuleService,
  MedusaContainer,
} from "@medusajs/framework/types"
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils"
import type { MedusaSuiteOptions } from "@medusajs/test-utils"

import type { HistoryPoint } from "../../src/lib/types"
import { OMNIBUS_MODULE } from "../../src/modules/omnibus"
import type OmnibusModuleService from "../../src/modules/omnibus/service"

export const DAY = 24 * 60 * 60 * 1000

export const daysAgo = (days: number) => new Date(Date.now() - days * DAY)

export function omnibus(container: MedusaContainer): OmnibusModuleService {
  return container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
}

export async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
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

export function responseOf(error: { response: { status: number } }) {
  return error.response
}

export async function historyOf(container: MedusaContainer, variantId: string): Promise<HistoryPoint[]> {
  const history = await omnibus(container).listHistory({
    variant_ids: [variantId],
    currency_code: "eur",
  })
  return history[variantId] ?? []
}

export const isOpen = (row: { valid_to: Date | null }) => row.valid_to === null

/** A recorded EUR row: amount, from, to, and source (base by default). */
export type SeedRow = [amount: number, from: Date, to: Date | null, source?: "base" | "sale"]

/** Replaces the recorded EUR history of a variant with the given rows. */
export async function seedHistory(container: MedusaContainer, variantId: string, rows: SeedRow[]) {
  const service = omnibus(container)
  const existing = await service.listOmnibusPriceEntries({ variant_id: variantId })
  await service.softDeleteOmnibusPriceEntries(existing.map((row) => row.id))
  await service.createOmnibusPriceEntries(
    rows.map(([amount, from, to, source = "base"]) => ({
      variant_id: variantId,
      product_id: existing[0]!.product_id,
      region_id: null,
      currency_code: "eur",
      price_list_id: source === "sale" ? "plist_seeded" : null,
      source,
      amount,
      valid_from: from,
      valid_to: to,
    }))
  )
}

/**
 * Sets a variant's EUR unit price straight in the Pricing module. No workflow
 * runs, so no event starts a sync.
 */
export async function setEurPrice(container: MedusaContainer, variantId: string, amount: number) {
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

export type ProductSetup = {
  status?: "published" | "draft"
  inChannel?: boolean
  sizes?: string[]
  /** An extra EUR price that applies only in this region. */
  regionPrice?: { region_id: string; amount: number }
}

/**
 * A webshop for each test: a sales channel and a publishable key linked to
 * it, set up before each test. Registers its own `beforeEach` and
 * `afterEach`, so call it at the top of the test suite.
 */
export type Shop = ReturnType<typeof useShop>

export function useShop({ api, getContainer, utils }: MedusaSuiteOptions) {
  let productCount = 0
  const shop = {
    container: undefined as unknown as MedusaContainer,
    salesChannelId: "",
    publishableKey: "",
    settle,
    createProduct,
    createMug,
    createSaleList,
    adminHeaders,
    storePrices,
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

  /** A product with one variant per size, each priced 100 EUR, 120 USD and 90 EUR from 5 units. */
  async function createProduct(setup: ProductSetup = {}) {
    const sizes = setup.sizes ?? ["One size"]
    productCount += 1
    const { result: products } = await createProductsWorkflow(shop.container).run({
      input: {
        products: [
          {
            title: `Ceramic mug ${productCount}`,
            status: setup.status ?? "published",
            sales_channels: setup.inChannel === false ? [] : [{ id: shop.salesChannelId }],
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
      await waitFor(() => historyOf(shop.container, id), (rows) => rows.length === 1)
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
    const { result: lists } = await createPriceListsWorkflow(shop.container).run({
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
    const user = await shop.container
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

  /** `GET /store/omnibus/prices`, with the shop's publishable key unless `key` says otherwise. */
  function storePrices(query: string, key: string | null = shop.publishableKey) {
    return api.get(`/store/omnibus/prices?${query}`, {
      headers: key ? { "x-publishable-api-key": key } : {},
    })
  }

  beforeEach(async () => {
    shop.container = getContainer()
    const { result: channels } = await createSalesChannelsWorkflow(shop.container).run({
      input: { salesChannelsData: [{ name: "Webshop" }] },
    })
    shop.salesChannelId = channels[0]!.id
    const { result: keys } = await createApiKeysWorkflow(shop.container).run({
      input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "test" }] },
    })
    shop.publishableKey = keys[0]!.token
    await linkSalesChannelsToApiKeyWorkflow(shop.container).run({
      input: { id: keys[0]!.id, add: [shop.salesChannelId] },
    })
  })

  afterEach(async () => {
    await settle()
  })

  return shop
}
