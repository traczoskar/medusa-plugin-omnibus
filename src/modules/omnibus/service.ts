import type { SqlEntityManager } from "@medusajs/framework/mikro-orm/postgresql"
import type { Context, InferEntityType, ModulesSdkTypes } from "@medusajs/framework/types"
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"

import { resolveOptions, type ResolvedOmnibusOptions } from "../../lib/options"
import { isEmptyChanges, planScopes, type HistoryChanges } from "../../lib/plan"
import {
  mergeScopes,
  scopeLockName,
  type DesiredRow,
  type HistoryScope,
  type StoredRow,
} from "../../lib/scopes"
import type { HistoryPoint } from "../../lib/types"
import OmnibusPriceEntry from "./models/omnibus-price-entry"
import { advisoryLockNames, LOCK_SQL } from "./sql"

type PriceEntry = InferEntityType<typeof OmnibusPriceEntry>

type InjectedDependencies = {
  omnibusPriceEntryService: ModulesSdkTypes.IMedusaInternalService<typeof OmnibusPriceEntry>
}

export type HistorySyncResult = {
  dropped: number
  ended: number
  extended: number
  created: number
}

function toStoredRow(entry: PriceEntry): StoredRow {
  return {
    id: entry.id,
    variant_id: entry.variant_id,
    currency_code: entry.currency_code,
    price_list_id: entry.price_list_id,
    amount: Number(entry.amount),
    source: entry.source,
    valid_from: entry.valid_from,
    valid_to: entry.valid_to,
  }
}

/** Filter for every stored row the scopes own. */
function ownedRowsFilter(scopes: readonly HistoryScope[]): Record<string, unknown> {
  const or: Array<Record<string, unknown>> = []
  const ids = (kind: "base" | "variant") =>
    scopes.flatMap((scope) => (scope.kind === kind ? [scope.variant_id] : []))
  const baseIds = ids("base")
  const variantIds = ids("variant")
  if (baseIds.length > 0) or.push({ variant_id: baseIds, price_list_id: null })
  if (variantIds.length > 0) or.push({ variant_id: variantIds })
  for (const scope of scopes) {
    if (scope.kind !== "price_list") continue
    or.push(
      scope.variant_ids === null
        ? { price_list_id: scope.price_list_id }
        : { price_list_id: scope.price_list_id, variant_id: scope.variant_ids }
    )
  }
  return { $or: or }
}

/**
 * The history table and its writer.
 *
 * Use `listHistory` and `syncHistory`. The CRUD methods that `MedusaService`
 * generates for `OmnibusPriceEntry` skip the locks and the planner, so they
 * can break the history; they exist because Medusa generates them, and are
 * not part of the plugin's API.
 */
class OmnibusModuleService extends MedusaService({ OmnibusPriceEntry }) {
  protected readonly options_: ResolvedOmnibusOptions
  protected readonly omnibusPriceEntryService_: InjectedDependencies["omnibusPriceEntryService"]

  constructor(dependencies: InjectedDependencies, options?: unknown) {
    super(...arguments)
    this.omnibusPriceEntryService_ = dependencies.omnibusPriceEntryService
    this.options_ = resolveOptions(options)
  }

  /**
   * Plugin options with defaults applied. Async like every public module
   * method, because a module can be called through a remote proxy.
   */
  async getOptions(): Promise<ResolvedOmnibusOptions> {
    return this.options_
  }

  /** History of each variant in one currency, oldest first. */
  @InjectManager()
  async listHistory(
    input: { variant_ids: string[]; currency_code: string },
    @MedusaContext() sharedContext: Context = {}
  ): Promise<Record<string, HistoryPoint[]>> {
    const ids = [...new Set(input.variant_ids.filter(Boolean))]
    const history: Record<string, HistoryPoint[]> = Object.fromEntries(
      ids.map((id) => [id, []])
    )
    if (ids.length === 0) return history
    const entries = await this.omnibusPriceEntryService_.list(
      { variant_id: ids, currency_code: input.currency_code.toLowerCase() },
      { take: null, order: { valid_from: "ASC" } },
      sharedContext
    )
    for (const entry of entries) {
      const { amount, valid_from, valid_to, source } = toStoredRow(entry)
      history[entry.variant_id]?.push({ amount, valid_from, valid_to, source })
    }
    return history
  }

  /**
   * Ids of the products' variants that have a price in effect now or later.
   * Medusa deletes a variant removed through a product update for good, so
   * this is how a product sync finds it.
   */
  @InjectManager()
  async listRecordedVariantIds(
    productIds: string[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const ids = [...new Set(productIds.filter(Boolean))]
    if (ids.length === 0) return []
    const entries = await this.omnibusPriceEntryService_.list(
      { product_id: ids, $or: [{ valid_to: null }, { valid_to: { $gt: new Date() } }] },
      { take: null, select: ["variant_id"] },
      sharedContext
    )
    return [...new Set(entries.map((entry) => entry.variant_id))].sort()
  }

  /**
   * Makes the history of `scopes` match the catalog, in one transaction.
   *
   * Takes every scope's advisory lock first and only then calls `loadDesired`
   * to read the current prices. Whoever held a lock before has committed, so
   * a sync never writes prices older than the ones already recorded.
   *
   * `now` defaults to the moment after `loadDesired` returns. Pass it only to
   * import a known past state (and in tests).
   */
  @InjectManager()
  async syncHistory(
    scopes: HistoryScope[],
    loadDesired: () => Promise<DesiredRow[]>,
    options: { now?: Date } = {},
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    return await this.syncHistory_(scopes, loadDesired, options, sharedContext)
  }

  @InjectTransactionManager()
  protected async syncHistory_(
    scopes: HistoryScope[],
    loadDesired: () => Promise<DesiredRow[]>,
    options: { now?: Date },
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    const owned = mergeScopes(scopes)
    if (owned.length === 0) return { dropped: 0, ended: 0, extended: 0, created: 0 }

    const manager = sharedContext.transactionManager as SqlEntityManager
    await manager.execute(LOCK_SQL, [advisoryLockNames(owned.map(scopeLockName))], "all")

    const desired = await loadDesired()
    const now = options.now ?? new Date()
    const entries = await this.omnibusPriceEntryService_.list(
      ownedRowsFilter(owned),
      { take: null },
      sharedContext
    )
    const changes = planScopes({
      scopes: owned,
      rows: entries.map(toStoredRow),
      desired,
      now,
    })
    await this.writeChanges_(changes, sharedContext)
    return {
      dropped: changes.drop.length,
      ended: changes.end.length,
      extended: changes.extend.length,
      created: changes.create.length,
    }
  }

  /**
   * MikroORM inserts before it updates within one flush, and the unique
   * indexes allow one open row per key, so rows that stop applying are
   * flushed before any row opens.
   */
  @InjectTransactionManager()
  protected async writeChanges_(
    changes: HistoryChanges,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    if (isEmptyChanges(changes)) return
    const manager = sharedContext.transactionManager as SqlEntityManager
    const entries = this.omnibusPriceEntryService_
    if (changes.drop.length > 0) await entries.softDelete(changes.drop, sharedContext)
    if (changes.end.length > 0) await entries.update(changes.end, sharedContext)
    await manager.flush()
    if (changes.extend.length > 0) await entries.update(changes.extend, sharedContext)
    if (changes.create.length > 0) await entries.create(changes.create, sharedContext)
  }
}

export default OmnibusModuleService
