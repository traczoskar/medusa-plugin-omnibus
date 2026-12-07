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
import {
  loadPriceListScopes,
  loadPriceSetOwners,
  loadStoreCurrencies,
  loadVariantPriceLists,
  loadVariants,
  loadVariantStates,
} from "./catalog"
import { excludesAny, exclusionOf, type ProductExclusion } from "../../lib/exclusions"
import { createLimiter } from "../../lib/limiter"
import { noHistoryChanges } from "../../lib/plan"
import { emitPricesUpdated } from "../../utils/events"
import { loadExcludedProductIds } from "../../utils/exclusions"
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
export const LOCK_TIMEOUT_SECONDS = 60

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
export function syncLimit(max: number | null): Limit {
  if (max === null) return unlimited
  let limit = limiters.get(max)
  if (!limit) {
    limit = createLimiter(max)
    limiters.set(max, limit)
  }
  return limit
}

/**
 * Which history each input touches. Reads only ids, never prices. When the
 * options exclude products, a live variant without a row in effect also
 * syncs the price lists that price it, so a product that is no longer
 * excluded gets its sale prices back at once.
 */
async function scopesFor(
  query: Query,
  omnibus: OmnibusModuleService,
  input: RecordPriceHistoryInput,
  exclusion: ProductExclusion
): Promise<HistoryScope[]> {
  const scopes: HistoryScope[] = []
  const productIds = input.product_ids ?? []
  const recorded = productIds.length > 0 ? await omnibus.listRecordedVariantIds(productIds) : []
  const variants = await loadVariantStates(query, {
    variantIds: [...(input.variant_ids ?? []), ...recorded],
    productIds,
  })
  for (const { variant_id } of variants.live) scopes.push({ kind: "base", variant_id })
  if (excludesAny(exclusion) && variants.live.length > 0) {
    const open = new Set(
      await omnibus.listRecordedVariantIds(variants.live.map((variant) => variant.product_id))
    )
    const unrecorded = variants.live.flatMap((variant) =>
      open.has(variant.variant_id) ? [] : [variant.variant_id]
    )
    for (const [listId, variantIds] of await loadVariantPriceLists(query, unrecorded)) {
      scopes.push({ kind: "price_list", price_list_id: listId, variant_ids: variantIds })
    }
  }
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

/**
 * The scopes to sync and their current prices. Runs while the scopes are
 * locked. A product the options exclude wants no rows: the base scope of
 * its variant becomes a `variant` scope (same lock), which owns every row of
 * the variant, so they all end.
 */
async function plannedSync(
  query: Query,
  scopes: readonly HistoryScope[],
  settings: {
    currencies: readonly string[]
    priceListTypes: readonly PriceListType[]
    exclusion: ProductExclusion
  }
): Promise<{ scopes: HistoryScope[]; desired: DesiredRow[] }> {
  const baseIds = scopes.flatMap((scope) => (scope.kind === "base" ? [scope.variant_id] : []))
  const variants = await loadVariants(query, baseIds)
  const rows = variants.flatMap((variant) => desiredBaseRows(variant, settings.currencies))

  const listScopes = scopes.flatMap((scope) => (scope.kind === "price_list" ? [scope] : []))
  const { lists, ownerByPriceSet } = await loadPriceListScopes(
    query,
    listScopes,
    settings.priceListTypes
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

  const excluded = await loadExcludedProductIds(
    query,
    [...variants.map((variant) => variant.product_id), ...rows.map((row) => row.product_id)],
    settings.exclusion
  )
  if (excluded.size === 0) return { scopes: [...scopes], desired: rows }
  const excludedVariants = new Set(
    variants.flatMap((variant) => (excluded.has(variant.product_id) ? [variant.id] : []))
  )
  return {
    scopes: scopes.map((scope) =>
      scope.kind === "base" && excludedVariants.has(scope.variant_id)
        ? { kind: "variant", variant_id: scope.variant_id }
        : scope
    ),
    desired: rows.filter((row) => !excluded.has(row.product_id)),
  }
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
 * Emits `omnibus.prices.updated` for the products whose history changed.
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
    const options = await omnibus.getOptions()
    const exclusion = exclusionOf(options)
    const scopes = await scopesFor(query, omnibus, input, exclusion)
    if (scopes.length === 0) return new StepResponse(noHistoryChanges())
    const currencies = options.currencies ?? (await loadStoreCurrencies(query))
    const result = await syncLimit(options.maxConcurrentSyncs)(() =>
      locking.execute(
        lockKeys(scopes),
        async (signal) => {
          const planned = await plannedSync(query, scopes, {
            currencies,
            priceListTypes: options.priceListTypes,
            exclusion,
          })
          signal?.throwIfAborted()
          return await omnibus.syncHistory(planned.scopes, planned.desired)
        },
        { timeout: LOCK_TIMEOUT_SECONDS }
      )
    )
    await emitPricesUpdated(container, result)
    return new StepResponse(result)
  }
)
