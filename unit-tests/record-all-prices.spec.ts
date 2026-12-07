import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import omnibusReconcileJob from "../src/jobs/medusa-plugin-omnibus-reconcile"
import { OMNIBUS_MODULE } from "../src/modules/omnibus"
import { recordAllPrices } from "../src/utils/record-all-prices"
import { recordPriceHistoryWorkflow } from "../src/workflows/record-price-history"

jest.mock("../src/workflows/record-price-history", () => ({
  recordPriceHistoryWorkflow: jest.fn(),
}))

type Input = { variant_ids?: string[]; price_list_ids?: string[] }

const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}_${String(index).padStart(5, "0")}`)

/** A container whose Query serves the given ids like Medusa: filtered by `id > last`, sorted, paged. */
function containerWith(args: {
  variants: string[]
  lists: string[]
  open?: { variant_ids: string[]; price_list_ids: string[] }
  reconcile?: boolean
  fail?: (input: Input) => boolean
}) {
  const runs: Input[] = []
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
  const query = {
    graph: async ({
      entity,
      filters,
      pagination,
    }: {
      entity: string
      filters: { id?: { $gt: string } }
      pagination: { take: number; order?: Record<string, string> }
    }) => {
      if (pagination.order?.id !== "ASC") throw new Error("ids must be read in order")
      const all = entity === "product_variant" ? args.variants : args.lists
      const after = filters.id?.$gt
      const data = [...all]
        .sort()
        .filter((id) => after === undefined || id > after)
        .slice(0, pagination.take)
        .map((id) => ({ id }))
      return { data }
    },
  }
  const omnibus = {
    listOpenHistoryIds: async () => args.open ?? { variant_ids: [], price_list_ids: [] },
    getOptions: async () => ({ reconcile: args.reconcile ?? true }),
  }
  const services: Record<string, unknown> = {
    [ContainerRegistrationKeys.LOGGER]: logger,
    [ContainerRegistrationKeys.QUERY]: query,
    [OMNIBUS_MODULE]: omnibus,
  }
  const container = { resolve: (key: string) => services[key] } as unknown as MedusaContainer
  jest.mocked(recordPriceHistoryWorkflow).mockImplementation((() => ({
    run: async ({ input }: { input: Input }) => {
      runs.push(input)
      if (args.fail?.(input)) throw new Error("sync failed")
      return { result: { dropped: 0, ended: 1, extended: 0, created: 2 } }
    },
  })) as never)
  return { container, runs, logger }
}

describe("recordAllPrices", () => {
  it("syncs every page of live ids and the ids with history that are gone", async () => {
    const variants = ids("variant", 2500)
    const { container, runs } = containerWith({
      variants,
      lists: ["plist_1", "plist_2"],
      open: { variant_ids: ["variant_00001", "variant_gone"], price_list_ids: ["plist_gone"] },
    })
    const { started, done } = recordAllPrices(container, { variants: 1000, price_lists: 1 })
    expect(started).toBe(true)
    expect(await done).toEqual({
      variants: 2501,
      price_lists: 3,
      changes: { dropped: 0, ended: 6, extended: 0, created: 12 },
      failed_batches: 0,
    })
    expect(runs.map((input) => input.variant_ids?.length ?? input.price_list_ids)).toEqual([
      1000,
      1000,
      501,
      ["plist_1"],
      ["plist_2"],
      ["plist_gone"],
    ])
    expect(runs.flatMap((input) => input.variant_ids ?? [])).toEqual([...variants, "variant_gone"])
  })

  it("goes on after a failed batch and counts only what synced", async () => {
    const { container, logger } = containerWith({
      variants: ["variant_1", "variant_2", "variant_3"],
      lists: ["plist_1"],
      fail: (input) => input.variant_ids?.includes("variant_1") ?? false,
    })
    expect(await recordAllPrices(container, { variants: 2, price_lists: 1 }).done).toEqual({
      variants: 1,
      price_lists: 1,
      changes: { dropped: 0, ended: 2, extended: 0, created: 4 },
      failed_batches: 1,
    })
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("1 failed batches"))
  })

  it("does not start a second sync while one runs", async () => {
    const { container, runs } = containerWith({ variants: ["variant_1"], lists: [] })
    const first = recordAllPrices(container)
    const second = recordAllPrices(container)
    expect(second.started).toBe(false)
    expect(second.done).toBe(first.done)
    await first.done
    expect(runs).toHaveLength(1)
    const third = recordAllPrices(container)
    expect(third.started).toBe(true)
    await third.done
  })
})

describe("the daily job", () => {
  it("runs a full sync", async () => {
    const { container, runs } = containerWith({ variants: ["variant_1"], lists: [] })
    await omnibusReconcileJob(container)
    expect(runs).toEqual([{ variant_ids: ["variant_1"] }])
  })

  it("does nothing with reconcile: false", async () => {
    const { container, runs } = containerWith({ variants: ["variant_1"], lists: [], reconcile: false })
    await omnibusReconcileJob(container)
    expect(runs).toEqual([])
  })
})
