import type { Context } from "@medusajs/framework/types"
import {
  generateEntityId,
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaError,
  MedusaService,
} from "@medusajs/framework/utils"

import { toDate } from "../../lib/calendar"
import type { ApplyHistoryInput, HistoryWrite } from "../../lib/batch"
import { toAmount } from "../../lib/money"
import { orderHistoryWrites } from "../../lib/order-writes"
import { resolveOptions, type ResolvedOmnibusOptions } from "../../lib/options"
import { planKeyClose, planKeyWrite, type KeyRow, type KeyWritePlan } from "../../lib/transition"
import type { HistoryPoint, HistorySource } from "../../lib/types"
import OmnibusPriceEntry from "./models/omnibus-price-entry"
import {
  asSqlManager,
  HAS_CURRENCY_HISTORY_SQL,
  INSERT_SQL,
  LOCK_VARIANT_SQL,
  rawAmount,
  SELECT_HISTORY_SQL,
  SELECT_KEY_ROWS_SQL,
  SELECT_PRICE_LIST_ROWS_SQL,
  SELECT_PRICE_LIST_VARIANTS_SQL,
  SELECT_VARIANT_ROWS_SQL,
  selectRows,
  SET_VALID_TO_SQL,
  SOFT_DELETE_SQL,
  variantLockKey,
  type SqlManager,
  type StoredRow,
} from "./sql"

const ID_PREFIX = "omph"

function unexpected(message: string): MedusaError {
  return new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `medusa-plugin-omnibus: ${message}`)
}

/** Postgres returns `numeric` as a string. */
function storedAmount(row: StoredRow): number {
  const amount = toAmount(row.amount)
  if (amount === null) throw unexpected(`unreadable amount on ${row.id}`)
  return amount
}

function toKeyRow(row: StoredRow): KeyRow {
  const validFrom = toDate(row.valid_from)
  if (!validFrom) throw unexpected(`unreadable valid_from on ${row.id}`)
  return {
    id: row.id,
    amount: storedAmount(row),
    valid_from: validFrom,
    valid_to: toDate(row.valid_to),
  }
}

function toHistoryPoint(row: StoredRow): HistoryPoint {
  const key = toKeyRow(row)
  return {
    amount: key.amount,
    valid_from: key.valid_from,
    valid_to: key.valid_to,
    source: row.source === "price_list" ? "price_list" : "base",
  }
}

function requireDate(value: string, field: string): Date {
  const date = toDate(value)
  if (!date) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `Invalid ${field}: ${value}`)
  }
  return date
}

class OmnibusModuleService extends MedusaService({ OmnibusPriceEntry }) {
  protected readonly options_: ResolvedOmnibusOptions

  constructor(container: Record<string, unknown>, options?: unknown) {
    super(...arguments)
    this.options_ = resolveOptions(options)
  }

  /** Plugin options with defaults applied. The only way other code reads them. */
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
    const history: Record<string, HistoryPoint[]> = {}
    for (const id of ids) history[id] = []
    if (ids.length === 0) return history
    const rows = await selectRows(asSqlManager(sharedContext.manager), SELECT_HISTORY_SQL, [
      ids,
      input.currency_code.toLowerCase(),
    ])
    for (const row of rows) history[row.variant_id]?.push(toHistoryPoint(row))
    return history
  }

  /**
   * Applies one batch in one transaction: every touched variant is locked
   * first, in id order, then closes run, then writes.
   */
  @InjectManager()
  async applyHistory(
    input: ApplyHistoryInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    await this.applyHistory_(input, sharedContext)
  }

  @InjectTransactionManager()
  protected async applyHistory_(
    input: ApplyHistoryInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    const manager = asSqlManager(sharedContext.transactionManager)
    if (manager.isInTransaction && !manager.isInTransaction()) {
      throw unexpected("applyHistory must run in a transaction")
    }
    const now = requireDate(input.now, "now")
    await this.lockVariants(manager, input)

    if (input.close_variant_ids.length > 0) {
      const rows = await selectRows(manager, SELECT_VARIANT_ROWS_SQL, [input.close_variant_ids])
      await this.closeRows(manager, rows, now)
    }
    if (input.close_price_list_ids.length > 0) {
      const rows = await selectRows(manager, SELECT_PRICE_LIST_ROWS_SQL, [input.close_price_list_ids])
      await this.closeRows(manager, rows, now)
    }
    for (const retain of input.retain_price_lists) {
      const keep = new Set(retain.keep.map((key) => `${key.variant_id}|${key.currency_code}`))
      const rows = await selectRows(manager, SELECT_PRICE_LIST_ROWS_SQL, [[retain.price_list_id]])
      await this.closeRows(
        manager,
        rows.filter((row) => !keep.has(`${row.variant_id}|${row.currency_code}`)),
        now
      )
    }
    for (const base of input.close_base) {
      if (base.currency_codes.length === 0) continue
      const lost = new Set(base.currency_codes)
      const rows = await selectRows(manager, SELECT_VARIANT_ROWS_SQL, [[base.variant_id]])
      await this.closeRows(
        manager,
        rows.filter((row) => row.source === "base" && lost.has(row.currency_code)),
        now
      )
    }
    for (const write of orderHistoryWrites(input.writes)) {
      await this.recordOne(manager, write, now)
    }
  }

  private async lockVariants(manager: SqlManager, input: ApplyHistoryInput): Promise<void> {
    const ids = new Set<string>([
      ...input.writes.map((write) => write.variant_id),
      ...input.close_variant_ids,
      ...input.close_base.map((base) => base.variant_id),
    ])
    const listIds = [
      ...input.close_price_list_ids,
      ...input.retain_price_lists.map((retain) => retain.price_list_id),
    ]
    if (listIds.length > 0) {
      const rows = (await manager.execute(SELECT_PRICE_LIST_VARIANTS_SQL, [listIds], "all")) as Array<{
        variant_id: string
      }>
      for (const row of rows) ids.add(row.variant_id)
    }
    for (const id of [...ids].sort()) {
      await manager.execute(LOCK_VARIANT_SQL, [variantLockKey(id)], "all")
    }
  }

  private async closeRows(manager: SqlManager, rows: StoredRow[], at: Date): Promise<void> {
    const closes = planKeyClose({ rows: rows.map(toKeyRow), at })
    await this.applyPlan(manager, { deleteIds: [], closes, update: null, insert: null }, null)
  }

  private async recordOne(manager: SqlManager, write: HistoryWrite, now: Date): Promise<void> {
    const currency = write.currency_code.toLowerCase()
    if (write.only_if_empty) {
      const found = await manager.execute(HAS_CURRENCY_HISTORY_SQL, [write.variant_id, currency], "all")
      if (Array.isArray(found) && found.length > 0) return
    }
    const rows = await selectRows(manager, SELECT_KEY_ROWS_SQL, [
      write.variant_id,
      currency,
      write.source,
      write.price_list_id,
    ])
    const plan = planKeyWrite({
      rows: rows.map(toKeyRow),
      write: {
        amount: write.amount,
        valid_from: requireDate(write.valid_from, "valid_from"),
        valid_to: write.valid_to ? requireDate(write.valid_to, "valid_to") : null,
      },
      now,
      currencyCode: currency,
    })
    await this.applyPlan(manager, plan, { ...write, currency_code: currency })
  }

  private async applyPlan(
    manager: SqlManager,
    plan: KeyWritePlan,
    write: (HistoryWrite & { source: HistorySource }) | null
  ): Promise<void> {
    for (const id of plan.deleteIds) {
      await manager.execute(SOFT_DELETE_SQL, [id], "run")
    }
    for (const close of plan.closes) {
      await manager.execute(SET_VALID_TO_SQL, [close.valid_to.toISOString(), close.id], "run")
    }
    if (plan.update) {
      await manager.execute(
        SET_VALID_TO_SQL,
        [plan.update.valid_to ? plan.update.valid_to.toISOString() : null, plan.update.id],
        "run"
      )
    }
    if (plan.insert && write) {
      await manager.execute(
        INSERT_SQL,
        [
          generateEntityId(undefined, ID_PREFIX),
          write.variant_id,
          write.price_set_id,
          write.currency_code,
          plan.insert.amount,
          rawAmount(plan.insert.amount),
          write.source,
          write.price_list_id,
          plan.insert.valid_from.toISOString(),
          plan.insert.valid_to ? plan.insert.valid_to.toISOString() : null,
        ],
        "run"
      )
    }
  }
}

export default OmnibusModuleService
