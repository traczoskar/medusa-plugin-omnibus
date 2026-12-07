import path from "path"

import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

import type { DesiredRow, HistoryScope } from "../../src/lib/scopes"
import { OMNIBUS_MODULE } from "../../src/modules/omnibus"
import type OmnibusModuleService from "../../src/modules/omnibus/service"

jest.setTimeout(60_000)

function at(iso: string): Date {
  return new Date(iso)
}

const BASE: HistoryScope = { kind: "base", variant_id: "variant_1" }
const LIST: HistoryScope = { kind: "price_list", price_list_id: "plist_1", variant_ids: null }

function base(amount: number, overrides: Partial<DesiredRow> = {}): DesiredRow {
  return {
    variant_id: "variant_1",
    currency_code: "eur",
    price_list_id: null,
    product_id: "prod_1",
    region_id: null,
    source: "base",
    amount,
    valid_from: null,
    valid_to: null,
    ...overrides,
  }
}

function sale(amount: number, from: string | null, to: string | null, overrides: Partial<DesiredRow> = {}) {
  return base(amount, {
    price_list_id: "plist_1",
    source: "sale",
    valid_from: from ? at(from) : null,
    valid_to: to ? at(to) : null,
    ...overrides,
  })
}

moduleIntegrationTestRunner<OmnibusModuleService>({
  moduleName: OMNIBUS_MODULE,
  resolve: path.join(__dirname, "../../src/modules/omnibus"),
  pathToMigrations: path.join(__dirname, "../../src/modules/omnibus/migrations"),
  moduleOptions: { timeZone: "Europe/Warsaw", currencies: ["eur"] },
  testSuite: ({ service, medusaApp }) => {
    /** Syncs as if the database clock showed `now`. */
    function sync(scopes: HistoryScope[], rows: DesiredRow[], now: string) {
      setClock(now)
      return service.syncHistory(scopes, rows)
    }

    /** Moves the database clock that the module reads. */
    function setClock(now: string) {
      const instance = medusaApp.modules[OMNIBUS_MODULE] as unknown as {
        currentTime(): Promise<Date>
      }
      jest.spyOn(instance, "currentTime").mockResolvedValue(at(now))
    }

    async function rows() {
      const entries = await service.listOmnibusPriceEntries(
        {},
        { take: null, order: { valid_from: "ASC" }, withDeleted: true }
      )
      return entries.map((entry) => ({
        variant_id: entry.variant_id,
        price_list_id: entry.price_list_id,
        source: entry.source,
        amount: Number(entry.amount),
        valid_from: new Date(entry.valid_from).toISOString(),
        valid_to: entry.valid_to ? new Date(entry.valid_to).toISOString() : null,
        deleted: entry.deleted_at !== null,
      }))
    }

    it("resolves the options it was given", async () => {
      expect(await service.getOptions()).toEqual({
        currencies: ["eur"],
        timeZone: "Europe/Warsaw",
        windowDays: 30,
        priceListTypes: ["sale", "override"],
        maxConcurrentSyncs: null,
        reconcile: true,
        reconcileSchedule: "30 2 * * *",
        admin: true,
        promotions: false,
        promotionCodes: [],
        excludeProductTags: [],
        excludeGiftCards: false,
      })
    })

    it("records a price, ignores the same price and switches on a change", async () => {
      await sync([BASE], [base(100)], "2026-03-01T10:00:00Z")
      await sync([BASE], [base(100)], "2026-03-05T10:00:00Z")
      const result = await sync([BASE], [base(80)], "2026-03-10T10:00:00Z")
      expect(result).toEqual({ dropped: 0, ended: 1, extended: 0, created: 1, product_ids: ["prod_1"] })
      expect(await rows()).toEqual([
        expect.objectContaining({ amount: 100, valid_from: "2026-03-01T10:00:00.000Z", valid_to: "2026-03-10T10:00:00.000Z" }),
        expect.objectContaining({ amount: 80, valid_from: "2026-03-10T10:00:00.000Z", valid_to: null }),
      ])
    })

    it("lists history per variant as numbers, oldest first, in one currency", async () => {
      await sync([BASE], [base(100), base(400, { currency_code: "pln" })], "2026-03-01T10:00:00Z")
      await sync([BASE], [base(80), base(400, { currency_code: "pln" })], "2026-03-10T10:00:00Z")
      const history = await service.listHistory({ variant_ids: ["variant_1", "variant_2"], currency_code: "EUR" })
      expect(history.variant_2).toEqual([])
      expect(history.variant_1).toEqual([
        { amount: 100, source: "base", region_id: null, valid_from: at("2026-03-01T10:00:00Z"), valid_to: at("2026-03-10T10:00:00Z") },
        { amount: 80, source: "base", region_id: null, valid_from: at("2026-03-10T10:00:00Z"), valid_to: null },
      ])
    })

    it("S8, S18: soft-deletes a future list row when the list goes away before it starts", async () => {
      await sync([BASE, LIST], [base(100), sale(50, "2026-03-15T00:00:00Z", null)], "2026-03-01T10:00:00Z")
      await sync([LIST], [], "2026-03-05T10:00:00Z")
      const history = await service.listHistory({ variant_ids: ["variant_1"], currency_code: "eur" })
      expect(history.variant_1).toEqual([expect.objectContaining({ amount: 100, valid_to: null })])
      expect((await rows()).find((row) => row.price_list_id)).toEqual(
        expect.objectContaining({ amount: 50, deleted: true })
      )
    })

    it("S19: moves a rescheduled future list", async () => {
      await sync([LIST], [sale(70, "2026-03-10T00:00:00Z", null)], "2026-03-01T10:00:00Z")
      await sync([LIST], [sale(70, "2026-03-15T00:00:00Z", null)], "2026-03-02T10:00:00Z")
      const live = (await rows()).filter((row) => !row.deleted)
      expect(live).toEqual([expect.objectContaining({ amount: 70, valid_from: "2026-03-15T00:00:00.000Z" })])
    })

    it("drops a future row and reopens the running row in one sync", async () => {
      const row = {
        variant_id: "variant_1",
        product_id: "prod_1",
        region_id: null,
        currency_code: "eur",
        amount: 70,
        source: "sale" as const,
        price_list_id: "plist_1",
      }
      // A run that ends on 31 March and an open-ended one from 10 April.
      await service.createOmnibusPriceEntries([
        { ...row, valid_from: at("2026-03-01T10:00:00Z"), valid_to: at("2026-03-31T00:00:00Z") },
        { ...row, valid_from: at("2026-04-10T00:00:00Z"), valid_to: null },
      ])
      // The list becomes one open-ended run: the April row goes, the March row reopens.
      await expect(sync([LIST], [sale(70, null, null)], "2026-03-20T10:00:00Z")).resolves.toEqual({
        dropped: 1,
        ended: 0,
        extended: 1,
        created: 0,
        product_ids: ["prod_1"],
      })
      const live = (await rows()).filter((entry) => !entry.deleted)
      expect(live).toEqual([expect.objectContaining({ valid_from: "2026-03-01T10:00:00.000Z", valid_to: null })])
    })

    it("ends every row of a deleted variant", async () => {
      await sync([BASE, LIST], [base(100), sale(70, null, null)], "2026-03-01T10:00:00Z")
      await sync([{ kind: "variant", variant_id: "variant_1" }], [], "2026-03-05T10:00:00Z")
      expect((await rows()).every((row) => row.valid_to === "2026-03-05T10:00:00.000Z")).toBe(true)
    })

    it("lists the variants of a product that still have a price", async () => {
      const second = { variant_id: "variant_2" }
      const elsewhere = { variant_id: "variant_3", product_id: "prod_2" }
      await sync(
        [BASE, { kind: "base", variant_id: "variant_2" }, { kind: "base", variant_id: "variant_3" }],
        [base(100), base(100, second), base(100, elsewhere)],
        "2026-03-01T10:00:00Z"
      )
      await sync([{ kind: "variant", variant_id: "variant_2" }], [], "2026-03-05T10:00:00Z")
      expect(await service.listRecordedVariantIds(["prod_1"])).toEqual(["variant_1"])
      expect(await service.listRecordedVariantIds([])).toEqual([])
    })

    it("lists the variants and price lists with a price in effect now or later", async () => {
      const ended = { kind: "price_list", price_list_id: "plist_2", variant_ids: null } as const
      const future = { kind: "price_list", price_list_id: "plist_3", variant_ids: null } as const
      await sync(
        [BASE, LIST, ended, future, { kind: "base", variant_id: "variant_2" }],
        [
          base(100),
          sale(70, null, "2026-04-01T00:00:00Z"),
          sale(60, null, "2026-03-03T00:00:00Z", { price_list_id: "plist_2" }),
          sale(50, "2026-05-01T00:00:00Z", null, { price_list_id: "plist_3" }),
          base(100, { variant_id: "variant_2" }),
        ],
        "2026-03-01T10:00:00Z"
      )
      // The future list goes away before it starts: its row is soft-deleted.
      await sync([future, { kind: "variant", variant_id: "variant_2" }], [], "2026-03-02T10:00:00Z")
      setClock("2026-03-05T10:00:00Z")
      expect(await service.listOpenHistoryIds()).toEqual({
        variant_ids: ["variant_1"],
        price_list_ids: ["plist_1"],
      })
    })

    it("syncs only the variants of a partial list scope", async () => {
      const other = { variant_id: "variant_2" }
      await sync([LIST], [sale(70, null, null), sale(60, null, null, other)], "2026-03-01T10:00:00Z")
      await sync(
        [{ kind: "price_list", price_list_id: "plist_1", variant_ids: ["variant_2"] }],
        [],
        "2026-03-05T10:00:00Z"
      )
      const byVariant = Object.fromEntries((await rows()).map((row) => [row.variant_id, row.valid_to]))
      expect(byVariant).toEqual({ variant_1: null, variant_2: "2026-03-05T10:00:00.000Z" })
    })

    it("S16: concurrent syncs leave one open row per key and no overlap", async () => {
      await Promise.all(
        [100, 90, 80, 70, 60].map((amount) => service.syncHistory([BASE, LIST], [base(amount), sale(amount - 5, null, null)]))
      )
      const live = (await rows()).filter((row) => !row.deleted)
      for (const key of [null, "plist_1"]) {
        const keyRows = live.filter((row) => row.price_list_id === key)
        expect(keyRows.filter((row) => row.valid_to === null)).toHaveLength(1)
        for (let i = 1; i < keyRows.length; i += 1) {
          expect(keyRows[i]!.valid_from >= keyRows[i - 1]!.valid_to!).toBe(true)
        }
      }
    })

    it("the database rejects a second open row for one key", async () => {
      const row = {
        variant_id: "variant_1",
        product_id: "prod_1",
        region_id: null,
        currency_code: "eur",
        amount: 100,
        source: "base" as const,
        price_list_id: null,
        valid_from: at("2026-03-01T10:00:00Z"),
        valid_to: null,
      }
      await service.createOmnibusPriceEntries(row)
      await expect(service.createOmnibusPriceEntries({ ...row, amount: 90 })).rejects.toThrow()
    })

    it("S27: keeps region prices apart from currency prices", async () => {
      const regional = { region_id: "reg_1" }
      await sync([BASE], [base(100), base(90, regional)], "2026-03-01T10:00:00Z")
      await sync([BASE], [base(100), base(85, regional)], "2026-03-10T10:00:00Z")
      const open = (await rows()).filter((row) => row.valid_to === null)
      expect(open.map((row) => row.amount).sort()).toEqual([100, 85])

      const currencyOnly = await service.listHistory({ variant_ids: ["variant_1"], currency_code: "eur" })
      expect(currencyOnly.variant_1!.map((point) => point.amount)).toEqual([100])
      const withRegion = await service.listHistory({
        variant_ids: ["variant_1"],
        currency_code: "eur",
        region_id: "reg_1",
      })
      // Rows that start in the same sync come in no defined order.
      expect(withRegion.variant_1!.map((point) => [point.amount, point.region_id]).sort()).toEqual([
        [100, null],
        [85, "reg_1"],
        [90, "reg_1"],
      ].sort())
    })

    it("the database rejects a second open row for one region key", async () => {
      const row = {
        variant_id: "variant_1",
        product_id: "prod_1",
        region_id: "reg_1",
        currency_code: "eur",
        amount: 90,
        source: "base" as const,
        price_list_id: null,
        valid_from: at("2026-03-01T10:00:00Z"),
        valid_to: null,
      }
      await service.createOmnibusPriceEntries(row)
      await service.createOmnibusPriceEntries({ ...row, region_id: "reg_2" })
      await expect(service.createOmnibusPriceEntries({ ...row, amount: 80 })).rejects.toThrow()
    })

    it("lists only rows that end at or after since, or never end", async () => {
      await sync([BASE], [base(100)], "2026-03-01T10:00:00Z")
      await sync([BASE], [base(90)], "2026-03-10T10:00:00Z")
      await sync([BASE], [base(80)], "2026-03-20T10:00:00Z")
      const history = await service.listHistory({
        variant_ids: ["variant_1"],
        currency_code: "eur",
        since: at("2026-03-15T00:00:00Z"),
      })
      expect(history.variant_1!.map((point) => point.amount)).toEqual([90, 80])
    })

    describe("promotions", () => {
      const SCOPE = { promotion_id: "promo_1", product_ids: null }
      const discount = (value: number, from: string | null, to: string | null = null) => ({
        promotion_id: "promo_1",
        product_id: "prod_1",
        campaign_id: "camp_1",
        code: "BW20",
        currency_code: null,
        type: "percentage" as const,
        value,
        valid_from: from ? at(from) : null,
        valid_to: to ? at(to) : null,
      })
      function syncPromotion(desired: ReturnType<typeof discount>[], now: string) {
        setClock(now)
        return service.syncPromotionHistory([SCOPE], desired)
      }

      it("records a planned promotion, keeps it, and ends it when the promotion stops", async () => {
        const planned = discount(20, "2026-11-27T00:00:00Z", "2026-12-01T00:00:00Z")
        expect(await syncPromotion([planned], "2026-11-20T10:00:00Z")).toEqual({
          dropped: 0,
          ended: 0,
          extended: 0,
          created: 1,
          product_ids: ["prod_1"],
        })
        expect(await syncPromotion([planned], "2026-11-28T10:00:00Z")).toEqual({
          dropped: 0,
          ended: 0,
          extended: 0,
          created: 0,
          product_ids: [],
        })
        expect(await syncPromotion([], "2026-11-29T10:00:00Z")).toMatchObject({ ended: 1 })

        const history = await service.listPromotionHistory({ product_ids: ["prod_1", "prod_2"] })
        expect(history.prod_2).toEqual([])
        expect(history.prod_1).toEqual([
          {
            promotion_id: "promo_1",
            type: "percentage",
            value: 20,
            currency_code: null,
            valid_from: at("2026-11-27T00:00:00Z"),
            valid_to: at("2026-11-29T10:00:00Z"),
          },
        ])
      })

      it("lists promotions with a row in effect now or later", async () => {
        await syncPromotion([discount(10, null)], "2026-11-20T10:00:00Z")
        setClock("2026-11-21T10:00:00Z")
        expect(await service.listOpenPromotionIds()).toEqual(["promo_1"])
        expect(await service.listOpenPromotionIds(["prod_1"])).toEqual(["promo_1"])
        expect(await service.listOpenPromotionIds(["prod_9"])).toEqual([])
      })
    })
  },
})
