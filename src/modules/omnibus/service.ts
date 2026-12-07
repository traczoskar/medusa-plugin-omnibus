import type { SqlEntityManager } from "@medusajs/framework/mikro-orm/postgresql"
import type { Context, InferEntityType, ModulesSdkTypes } from "@medusajs/framework/types"
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"

import { resolveOptions, type ResolvedOmnibusOptions } from "../../lib/options"
import {
  isEmptyChanges,
  noHistoryChanges,
  planPromotionScopes,
  planScopes,
  syncResultOf,
  type HistoryChanges,
  type HistorySyncResult,
} from "../../lib/plan"
import {
  ownedPromotionRowsFilter,
  promotionLockKeys,
  type PromotionScope,
} from "../../lib/promotion-scopes"
import type { DesiredPromotionRow, StoredPromotionRow } from "../../lib/promotions"
import type { PromotionPoint } from "../../lib/timeline"
import {
  lockKeys,
  mergeScopes,
  ownedRowsFilter,
  type DesiredRow,
  type HistoryScope,
  type StoredRow,
} from "../../lib/scopes"
import type { HistoryPoint } from "../../lib/types"
import OmnibusPriceEntry from "./models/omnibus-price-entry"
import OmnibusPromotionEntry from "./models/omnibus-promotion-entry"
import { CURRENCY_CODES_SQL, LOCK_SQL, NOW_SQL, OPEN_SCOPES_SQL } from "./sql"

type PriceEntry = InferEntityType<typeof OmnibusPriceEntry>

type PromotionEntry = InferEntityType<typeof OmnibusPromotionEntry>

type InjectedDependencies = {
  omnibusPriceEntryService: ModulesSdkTypes.IMedusaInternalService<typeof OmnibusPriceEntry>
  omnibusPromotionEntryService: ModulesSdkTypes.IMedusaInternalService<
    typeof OmnibusPromotionEntry
  >
}

export type { HistorySyncResult }

/** Ids with a row in effect now or later, each sorted. */
export type OpenHistoryIds = {
  variant_ids: string[]
  price_list_ids: string[]
}

export type ListHistoryInput = {
  variant_ids: string[]
  currency_code: string
  /** Also return the prices of this region. Default: only currency prices. */
  region_id?: string | null
  /** Only rows that end at or after this moment, or never end. Default: all. */
  since?: Date | null
}

function toHistoryPoint(entry: PriceEntry): HistoryPoint {
  return {
    amount: Number(entry.amount),
    valid_from: entry.valid_from,
    valid_to: entry.valid_to,
    source: entry.source,
    region_id: entry.region_id,
  }
}

export type ListPromotionHistoryInput = {
  product_ids: string[]
  /** Only rows that end at or after this moment, or never end. Default: all. */
  since?: Date | null
}

function toPromotionPoint(entry: PromotionEntry): PromotionPoint {
  return {
    promotion_id: entry.promotion_id,
    type: entry.type,
    value: Number(entry.value),
    currency_code: entry.currency_code,
    valid_from: entry.valid_from,
    valid_to: entry.valid_to,
  }
}

function toStoredPromotionRow(entry: PromotionEntry): StoredPromotionRow {
  return {
    id: entry.id,
    product_id: entry.product_id,
    campaign_id: entry.campaign_id,
    ...toPromotionPoint(entry),
  }
}

/** The part of a history table's internal service a sync uses. */
type HistoryTable<Entry extends HistoryEntry, Created extends { product_id: string }> = {
  list(
    filters: Record<string, unknown>,
    config: { take: null },
    sharedContext: Context
  ): Promise<Entry[]>
  softDelete(ids: string[], sharedContext: Context): Promise<unknown>
  update(data: Array<{ id: string; valid_to: Date | null }>, sharedContext: Context): Promise<unknown>
  create(data: Created[], sharedContext: Context): Promise<unknown>
}

/** What a sync reads of every stored row. */
type HistoryEntry = { id: string; product_id: string }

/** How one sync reads and plans a history table (see `syncTable_`). */
type TableSync<Entry extends HistoryEntry, Row, Created extends { product_id: string }> = {
  table: HistoryTable<Entry, Created>
  lockKeys: string[]
  /** Every row the sync owns, in the syntax of Medusa's module services. */
  owned: Record<string, unknown>
  toRow: (entry: Entry) => Row
  plan: (rows: Row[], now: Date) => HistoryChanges<Created>
}

function toStoredRow(entry: PriceEntry): StoredRow {
  return {
    id: entry.id,
    variant_id: entry.variant_id,
    currency_code: entry.currency_code,
    price_list_id: entry.price_list_id,
    ...toHistoryPoint(entry),
  }
}

/**
 * The history table and its writer.
 *
 * Use `listHistory`, `listCurrencyCodes`, `listSaleVariantIds`,
 * `listRecordedVariantIds`, `syncHistory`, and for promotions
 * `listPromotionHistory`, `listOpenPromotionIds`, `listPromotedProductIds`,
 * `listPromotionIdsOfCampaigns` and `syncPromotionHistory`.
 * The CRUD methods that `MedusaService` generates for the entries skip the
 * locks and the planner, so they can break the history; they exist because
 * Medusa generates them, and are not part of the plugin's API.
 */
class OmnibusModuleService extends MedusaService({ OmnibusPriceEntry, OmnibusPromotionEntry }) {
  protected readonly options_: ResolvedOmnibusOptions
  protected readonly omnibusPriceEntryService_: InjectedDependencies["omnibusPriceEntryService"]
  protected readonly omnibusPromotionEntryService_: InjectedDependencies["omnibusPromotionEntryService"]

  constructor(dependencies: InjectedDependencies, options?: unknown) {
    super(...arguments)
    this.omnibusPriceEntryService_ = dependencies.omnibusPriceEntryService
    this.omnibusPromotionEntryService_ = dependencies.omnibusPromotionEntryService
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
    input: ListHistoryInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<Record<string, HistoryPoint[]>> {
    const ids = [...new Set(input.variant_ids.filter(Boolean))]
    const history: Record<string, HistoryPoint[]> = Object.fromEntries(
      ids.map((id) => [id, []])
    )
    if (ids.length === 0) return history
    const regions: Array<Record<string, unknown>> = [{ region_id: null }]
    if (input.region_id) regions.push({ region_id: input.region_id })
    const conditions: Array<Record<string, unknown>> = [{ $or: regions }]
    if (input.since) {
      conditions.push({ $or: [{ valid_to: null }, { valid_to: { $gte: input.since } }] })
    }
    const entries = await this.omnibusPriceEntryService_.list(
      {
        variant_id: ids,
        currency_code: input.currency_code.toLowerCase(),
        $and: conditions,
      },
      { take: null, order: { valid_from: "ASC" } },
      sharedContext
    )
    for (const entry of entries) {
      history[entry.variant_id]?.push(toHistoryPoint(entry))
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
    const now = await this.currentTime(sharedContext.manager as SqlEntityManager)
    const entries = await this.omnibusPriceEntryService_.list(
      { product_id: ids, $or: [{ valid_to: null }, { valid_to: { $gt: now } }] },
      { take: null, select: ["variant_id"] },
      sharedContext
    )
    return [...new Set(entries.map((entry) => entry.variant_id))].sort()
  }

  /**
   * Currencies with a recorded price of the whole currency (not a region
   * price) for any of the variants, sorted.
   */
  @InjectManager()
  async listCurrencyCodes(
    variantIds: string[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const ids = [...new Set(variantIds.filter(Boolean))]
    if (ids.length === 0) return []
    const manager = sharedContext.manager as SqlEntityManager
    const rows = await manager.execute<Array<{ currency_code: string }>>(
      CURRENCY_CODES_SQL,
      [ids],
      "all"
    )
    return rows.map((row) => row.currency_code)
  }

  /**
   * Variants with a sale price list price of the whole currency in effect
   * now, per currency, each list sorted. Optionally for one currency only.
   */
  @InjectManager()
  async listSaleVariantIds(
    currencyCode?: string | null,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<Record<string, string[]>> {
    const now = await this.currentTime(sharedContext.manager as SqlEntityManager)
    const entries = await this.omnibusPriceEntryService_.list(
      {
        source: "sale",
        region_id: null,
        ...(currencyCode ? { currency_code: currencyCode.toLowerCase() } : {}),
        valid_from: { $lte: now },
        $or: [{ valid_to: null }, { valid_to: { $gt: now } }],
      },
      { take: null, select: ["variant_id", "currency_code"] },
      sharedContext
    )
    const byCurrency = new Map<string, Set<string>>()
    for (const entry of entries) {
      const ids = byCurrency.get(entry.currency_code) ?? new Set<string>()
      ids.add(entry.variant_id)
      byCurrency.set(entry.currency_code, ids)
    }
    return Object.fromEntries(
      [...byCurrency.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([code, ids]) => [code, [...ids].sort()])
    )
  }

  /**
   * Variants and price lists that have a price in effect now or later. A
   * full sync of these ids closes the history of whatever was deleted
   * without an event.
   */
  @InjectManager()
  async listOpenHistoryIds(@MedusaContext() sharedContext: Context = {}): Promise<OpenHistoryIds> {
    const manager = sharedContext.manager as SqlEntityManager
    const now = await this.currentTime(manager)
    const rows = await manager.execute<Array<{ variant_id: string; price_list_id: string | null }>>(
      OPEN_SCOPES_SQL,
      [now],
      "all"
    )
    const variantIds = new Set<string>()
    const priceListIds = new Set<string>()
    for (const row of rows) {
      variantIds.add(row.variant_id)
      if (row.price_list_id) priceListIds.add(row.price_list_id)
    }
    return { variant_ids: [...variantIds].sort(), price_list_ids: [...priceListIds].sort() }
  }

  /**
   * Makes the history of `scopes` match `desired` from now on, in one short
   * transaction.
   *
   * The caller holds the scopes' locks while it reads `desired` and calls
   * this, so syncs of one scope never interleave (see
   * `recordPriceHistoryWorkflow`). The transaction also takes an advisory
   * lock per scope, so concurrent writes of one scope never break the history
   * even when the caller's lock does not span processes.
   */
  @InjectManager()
  async syncHistory(
    scopes: HistoryScope[],
    desired: DesiredRow[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    return await this.syncHistory_(scopes, desired, sharedContext)
  }

  /** Recorded promotion discounts of each product, oldest first. */
  @InjectManager()
  async listPromotionHistory(
    input: ListPromotionHistoryInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<Record<string, PromotionPoint[]>> {
    const ids = [...new Set(input.product_ids.filter(Boolean))]
    const history: Record<string, PromotionPoint[]> = Object.fromEntries(ids.map((id) => [id, []]))
    if (ids.length === 0) return history
    const entries = await this.omnibusPromotionEntryService_.list(
      {
        product_id: ids,
        ...(input.since
          ? { $or: [{ valid_to: null }, { valid_to: { $gte: input.since } }] }
          : {}),
      },
      { take: null, order: { valid_from: "ASC" } },
      sharedContext
    )
    for (const entry of entries) {
      history[entry.product_id]?.push(toPromotionPoint(entry))
    }
    return history
  }

  /**
   * Promotions with a row in effect now or later, sorted. With `productIds`,
   * only those with such a row for one of the products.
   */
  @InjectManager()
  async listOpenPromotionIds(
    productIds?: string[] | null,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const ids = productIds ? [...new Set(productIds.filter(Boolean))] : null
    if (ids && ids.length === 0) return []
    const now = await this.currentTime(sharedContext.manager as SqlEntityManager)
    const entries = await this.omnibusPromotionEntryService_.list(
      {
        ...(ids ? { product_id: ids } : {}),
        $or: [{ valid_to: null }, { valid_to: { $gt: now } }],
      },
      { take: null, select: ["promotion_id"] },
      sharedContext
    )
    return [...new Set(entries.map((entry) => entry.promotion_id))].sort()
  }

  /**
   * Products with a promotion row in effect now, sorted. With
   * `currencyCode`, only rows that apply in that currency.
   */
  @InjectManager()
  async listPromotedProductIds(
    currencyCode?: string | null,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const now = await this.currentTime(sharedContext.manager as SqlEntityManager)
    const conditions: Array<Record<string, unknown>> = [
      { $or: [{ valid_to: null }, { valid_to: { $gt: now } }] },
    ]
    if (currencyCode) {
      conditions.push({
        $or: [{ currency_code: null }, { currency_code: currencyCode.toLowerCase() }],
      })
    }
    const entries = await this.omnibusPromotionEntryService_.list(
      { valid_from: { $lte: now }, $and: conditions },
      { take: null, select: ["product_id"] },
      sharedContext
    )
    return [...new Set(entries.map((entry) => entry.product_id))].sort()
  }

  /** Promotions with any row recorded in one of the campaigns, sorted. */
  @InjectManager()
  async listPromotionIdsOfCampaigns(
    campaignIds: string[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<string[]> {
    const ids = [...new Set(campaignIds.filter(Boolean))]
    if (ids.length === 0) return []
    const entries = await this.omnibusPromotionEntryService_.list(
      { campaign_id: ids },
      { take: null, select: ["promotion_id"] },
      sharedContext
    )
    return [...new Set(entries.map((entry) => entry.promotion_id))].sort()
  }

  /**
   * Makes the promotion rows of `scopes` match `desired` from now on, like
   * `syncHistory` does for prices, with an advisory lock per promotion.
   */
  @InjectManager()
  async syncPromotionHistory(
    scopes: PromotionScope[],
    desired: DesiredPromotionRow[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    return await this.syncPromotionHistory_(scopes, desired, sharedContext)
  }

  @InjectTransactionManager()
  protected async syncPromotionHistory_(
    scopes: PromotionScope[],
    desired: DesiredPromotionRow[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    if (scopes.length === 0) return noHistoryChanges()
    return await this.syncTable_(
      {
        table: this.omnibusPromotionEntryService_,
        lockKeys: promotionLockKeys(scopes.map((scope) => scope.promotion_id)),
        owned: ownedPromotionRowsFilter(scopes),
        toRow: toStoredPromotionRow,
        plan: (rows, now) => planPromotionScopes({ scopes, rows, desired, now }),
      },
      sharedContext
    )
  }

  /**
   * The sync's "now", from the database clock (see `NOW_SQL`). A method so
   * tests can move the clock.
   */
  protected async currentTime(manager: SqlEntityManager): Promise<Date> {
    const [row] = await manager.execute<Array<{ now: Date | string }>>(NOW_SQL, [], "all")
    return new Date(row!.now)
  }

  @InjectTransactionManager()
  protected async syncHistory_(
    scopes: HistoryScope[],
    desired: DesiredRow[],
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    const owned = mergeScopes(scopes)
    if (owned.length === 0) return noHistoryChanges()
    return await this.syncTable_(
      {
        table: this.omnibusPriceEntryService_,
        lockKeys: lockKeys(owned),
        owned: ownedRowsFilter(owned),
        toRow: toStoredRow,
        plan: (rows, now) => planScopes({ scopes: owned, rows, desired, now }),
      },
      sharedContext
    )
  }

  /**
   * Takes the advisory locks, reads the rows the sync owns that apply now or
   * later (rows that ended never change, N5), plans and writes. Runs in the
   * caller's transaction.
   */
  @InjectTransactionManager()
  protected async syncTable_<Entry extends HistoryEntry, Row, Created extends { product_id: string }>(
    sync: TableSync<Entry, Row, Created>,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<HistorySyncResult> {
    const manager = sharedContext.transactionManager as SqlEntityManager
    await manager.execute(LOCK_SQL, [sync.lockKeys], "all")
    const now = await this.currentTime(manager)
    const entries = await sync.table.list(
      { $and: [sync.owned, { $or: [{ valid_to: null }, { valid_to: { $gt: now } }] }] },
      { take: null },
      sharedContext
    )
    const changes = sync.plan(entries.map(sync.toRow), now)
    await this.writeChanges_(sync.table, changes, sharedContext)
    return syncResultOf(changes, entries)
  }

  /**
   * MikroORM inserts before it updates within one flush, and the unique
   * indexes allow one open row per key, so rows that stop applying are
   * flushed before any row opens.
   */
  @InjectTransactionManager()
  protected async writeChanges_<Created extends { product_id: string }>(
    table: HistoryTable<HistoryEntry, Created>,
    changes: HistoryChanges<Created>,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    if (isEmptyChanges(changes)) return
    const manager = sharedContext.transactionManager as SqlEntityManager
    if (changes.drop.length > 0) await table.softDelete(changes.drop, sharedContext)
    if (changes.end.length > 0) await table.update(changes.end, sharedContext)
    await manager.flush()
    if (changes.extend.length > 0) await table.update(changes.extend, sharedContext)
    if (changes.create.length > 0) await table.create(changes.create, sharedContext)
  }
}

export default OmnibusModuleService
