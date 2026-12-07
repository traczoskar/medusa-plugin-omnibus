import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import type { HistorySyncResult } from "../modules/omnibus/service"
import { recordPriceHistoryWorkflow } from "../workflows/record-price-history"
import { queryOf, type Query } from "./query"

export type RecordAllPricesResult = {
  /** Variants synced: the live ones and the deleted ones that still had history. */
  variants: number
  /** Price lists synced, counted the same way. */
  price_lists: number
  /** History changes the syncs made. */
  changes: Omit<HistorySyncResult, "product_ids">
  /** Batches that failed. The next full sync retries them. */
  failed_batches: number
}

export type BatchSizes = {
  variants: number
  /**
   * A price list syncs with all of its prices while it holds the list's
   * lock, so lists sync one at a time by default.
   */
  price_lists: number
}

const DEFAULT_BATCH_SIZES: BatchSizes = { variants: 200, price_lists: 1 }

/** Ids read per page. */
const PAGE_SIZE = 1000

/** Ids of every live record of an entity, read page by page after the last id. */
async function liveIds(query: Query, entity: "product_variant" | "price_list"): Promise<string[]> {
  const ids: string[] = []
  for (;;) {
    const last = ids[ids.length - 1]
    const { data } = await query.graph({
      entity,
      fields: ["id"],
      filters: last === undefined ? {} : { id: { $gt: last } },
      pagination: { take: PAGE_SIZE, order: { id: "ASC" } },
    })
    for (const entry of data as Array<{ id?: unknown }>) {
      if (typeof entry?.id === "string") ids.push(entry.id)
    }
    if (data.length < PAGE_SIZE || ids[ids.length - 1] === last) return ids
  }
}

function batches(ids: readonly string[], size: number): string[][] {
  const result: string[][] = []
  for (let index = 0; index < ids.length; index += size) {
    result.push(ids.slice(index, index + size))
  }
  return result
}

/** Sorted ids of both lists, each once. */
function union(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])].sort()
}

async function run(container: MedusaContainer, sizes: BatchSizes): Promise<RecordAllPricesResult> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const query = queryOf(container)
  logger.info("medusa-plugin-omnibus: full sync started")

  // Ids with history that no longer exist were deleted without an event. The
  // sync finds out which ids are gone and ends their history.
  const open = await omnibus.listOpenHistoryIds()
  const variantIds = union(await liveIds(query, "product_variant"), open.variant_ids)
  const listIds = union(await liveIds(query, "price_list"), open.price_list_ids)

  const result: RecordAllPricesResult = {
    variants: 0,
    price_lists: 0,
    changes: { dropped: 0, ended: 0, extended: 0, created: 0 },
    failed_batches: 0,
  }
  const work = [
    ...batches(variantIds, sizes.variants).map((ids) => ({
      kind: "variants" as const,
      ids,
      input: { variant_ids: ids },
    })),
    ...batches(listIds, sizes.price_lists).map((ids) => ({
      kind: "price_lists" as const,
      ids,
      input: { price_list_ids: ids },
    })),
  ]
  for (const batch of work) {
    try {
      const { result: changes } = await recordPriceHistoryWorkflow(container).run({
        input: batch.input,
      })
      result[batch.kind] += batch.ids.length
      result.changes.dropped += changes.dropped
      result.changes.ended += changes.ended
      result.changes.extended += changes.extended
      result.changes.created += changes.created
    } catch (error) {
      result.failed_batches += 1
      logger.error(
        `medusa-plugin-omnibus: full sync of ${batch.ids.length} ${batch.kind === "variants" ? "variants" : "price lists"} failed`,
        error as Error
      )
    }
  }

  const { created, ended, dropped } = result.changes
  const summary = `${result.variants} variants, ${result.price_lists} price lists; ${created} rows created, ${ended} ended, ${dropped} dropped`
  if (result.failed_batches > 0) {
    logger.warn(
      `medusa-plugin-omnibus: full sync finished with ${result.failed_batches} failed batches (${summary})`
    )
  } else {
    logger.info(`medusa-plugin-omnibus: full sync finished (${summary})`)
  }
  return result
}

let running: Promise<RecordAllPricesResult> | null = null

/**
 * Syncs the history of every variant and price list, in batches, and closes
 * the history of those deleted without an event. Repairs whatever a missed
 * event left behind. Safe to run at any time: a price that did not change is
 * not recorded again, and each batch takes the same locks as any sync.
 *
 * A batch that fails is logged and counted, and the rest go on. If the ids
 * cannot be read at all, the sync stops and `done` rejects.
 *
 * One full sync runs per process at a time: a call while one runs does not
 * start another (`started: false`) and returns the running one.
 */
export function recordAllPrices(
  container: MedusaContainer,
  sizes: BatchSizes = DEFAULT_BATCH_SIZES
): { started: boolean; done: Promise<RecordAllPricesResult> } {
  if (running) return { started: false, done: running }
  const done = run(container, sizes).finally(() => {
    running = null
  })
  running = done
  return { started: true, done }
}
