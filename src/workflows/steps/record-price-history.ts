import type { ILockingModule } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import {
  desiredBaseRows,
  desiredPriceListRows,
  lockKeys,
  mergeScopes,
  type DesiredRow,
  type HistoryScope,
} from "../../lib/scopes"
import type { PriceListType } from "../../lib/types"
import { OMNIBUS_MODULE } from "../../modules/omnibus"
import type OmnibusModuleService from "../../modules/omnibus/service"
import type { HistorySyncResult } from "../../modules/omnibus/service"
import {
  loadPriceLists,
  loadStoreCurrencies,
  loadPriceSetOwners,
  loadVariantPriceSets,
  loadVariants,
  loadVariantStates,
} from "./catalog"
import { createLimiter } from "../../utils/limiter"
import { queryOf, type Query } from "../../utils/query"

export type RecordPriceHistoryInput = {
  /** Variants whose prices may have changed, or that were deleted. */
  variant_ids?: string[]
  /** Products whose variants' prices may have changed, or that were deleted. */
  product_ids?: string[]
  /** Price lists that were created, changed or deleted. */
  price_list_ids?: string[]
  /** Prices added to, changed in or removed from a price list, by price set. */
  price_list_prices?: Array<{ price_list_id: string; price_set_ids: string[] }>
}

export const recordPriceHistoryStepId = "omnibus-record-price-history"

/** How long a sync waits for another sync of the same scope to finish. */
const LOCK_TIMEOUT_SECONDS = 60

type Limit = <T>(job: () => Promise<T>) => Promise<T>

const unlimited: Limit = (job) => job()

/** One limiter per limit, shared by every sync of this process. */
const limiters = new Map<number, Limit>()

/**
 * Limits the syncs that wait for or hold locks at once in this process
 * (option `maxConcurrentSyncs`). Some locking providers (Postgres) hold a
 * database connection for each of them, so a limit keeps a burst of events
 * from taking the whole connection pool.
 */
function syncLimit(max: number | null): Limit {
  if (max === null) return unlimited
  let limit = limiters.get(max)
  if (!limit) {
    limit = createLimiter(max)
    limiters.set(max, limit)
  }
  return limit
}

/** Which history each input touches. Reads only ids, never prices. */
async function scopesFor(
  query: Query,
  omnibus: OmnibusModuleService,
  input: RecordPriceHistoryInput
): Promise<HistoryScope[]> {
  const scopes: HistoryScope[] = []
  const productIds = input.product_ids ?? []
  const recorded = productIds.length > 0 ? await omnibus.listRecordedVariantIds(productIds) : []
  const variants = await loadVariantStates(query, {
    variantIds: [...(input.variant_ids ?? []), ...recorded],
    productIds,
  })
  for (const id of variants.live) scopes.push({ kind: "base", variant_id: id })
  for (const id of variants.removed) scopes.push({ kind: "variant", variant_id: id })
  for (const id of input.price_list_ids ?? []) {
    scopes.push({ kind: "price_list", price_list_id: id, variant_ids: null })
  }

  const partial = input.price_list_prices ?? []
  const ownerByPriceSet = await loadPriceSetOwners(
    query,
    partial.flatMap((entry) => entry.price_set_ids)
  )
  for (const entry of partial) {
    const variantIds = entry.price_set_ids.flatMap((id) => {
      const owner = ownerByPriceSet.get(id)
      return owner ? [owner.variant_id] : []
    })
    if (variantIds.length > 0) {
      scopes.push({ kind: "price_list", price_list_id: entry.price_list_id, variant_ids: variantIds })
    }
  }
  return mergeScopes(scopes)
}

/** Current prices for the scopes. Runs while the scopes are locked. */
async function desiredRowsFor(
  query: Query,
  scopes: readonly HistoryScope[],
  settings: { currencies: readonly string[]; priceListTypes: readonly PriceListType[] }
): Promise<DesiredRow[]> {
  const baseIds = scopes.flatMap((scope) => (scope.kind === "base" ? [scope.variant_id] : []))
  const rows = (await loadVariants(query, baseIds)).flatMap((variant) =>
    desiredBaseRows(variant, settings.currencies)
  )

  const listScopes = scopes.flatMap((scope) => (scope.kind === "price_list" ? [scope] : []))
  const priceSetByVariant = await loadVariantPriceSets(
    query,
    listScopes.flatMap((scope) => scope.variant_ids ?? [])
  )
  const lists = await loadPriceLists(
    query,
    listScopes.map((scope) => ({
      price_list_id: scope.price_list_id,
      price_set_ids:
        scope.variant_ids === null
          ? null
          : scope.variant_ids.flatMap((id) => {
              const priceSetId = priceSetByVariant.get(id)
              return priceSetId ? [priceSetId] : []
            }),
    }))
  )
  const ownerByPriceSet = await loadPriceSetOwners(
    query,
    [...lists.values()].flatMap((list) => list.prices.map((price) => price.price_set_id))
  )
  for (const scope of listScopes) {
    rows.push(
      ...desiredPriceListRows({
        list: lists.get(scope.price_list_id) ?? null,
        scope,
        ownerByPriceSet,
        priceListTypes: settings.priceListTypes,
        currencies: settings.currencies,
      })
    )
  }
  return rows
}

/**
 * Syncs the history of whatever the input touched.
 *
 * Holds Medusa's lock (the Locking module) on every touched scope while it
 * reads the current prices and writes, so syncs of one scope run one after
 * another and the last one wins. No database transaction stays open while
 * the prices are read. With more than one Medusa process, configure a shared
 * locking provider. Option `maxConcurrentSyncs` limits the syncs that wait
 * for or hold locks at once in one process.
 *
 * There is no compensation: the history records prices that were shown, and
 * the next sync of the same scope converges it again.
 */
export const recordPriceHistoryStep = createStep(
  recordPriceHistoryStepId,
  async (input: RecordPriceHistoryInput, { container }) => {
    const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
    const locking = container.resolve<ILockingModule>(Modules.LOCKING)
    const query = queryOf(container)
    const scopes = await scopesFor(query, omnibus, input)
    if (scopes.length === 0) {
      return new StepResponse<HistorySyncResult>({ dropped: 0, ended: 0, extended: 0, created: 0 })
    }
    const options = await omnibus.getOptions()
    const currencies = options.currencies ?? (await loadStoreCurrencies(query))
    const result = await syncLimit(options.maxConcurrentSyncs)(() =>
      locking.execute(
        lockKeys(scopes),
        async (signal) => {
          const desired = await desiredRowsFor(query, scopes, {
            currencies,
            priceListTypes: options.priceListTypes,
          })
          signal?.throwIfAborted()
          return await omnibus.syncHistory(scopes, desired)
        },
        { timeout: LOCK_TIMEOUT_SECONDS }
      )
    )
    return new StepResponse(result)
  }
)
