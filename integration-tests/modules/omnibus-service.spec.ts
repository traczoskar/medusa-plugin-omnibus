import path from "path"

import { moduleIntegrationTestRunner } from "@medusajs/test-utils"

import { emptyApplyInput, type ApplyHistoryInput, type HistoryWrite } from "../../src/lib/batch"
import { OMNIBUS_MODULE } from "../../src/modules/omnibus"
import type OmnibusModuleService from "../../src/modules/omnibus/service"

jest.setTimeout(60_000)

const NOW = new Date("2026-03-10T12:00:00.000Z")

function at(iso: string): Date {
  return new Date(iso)
}

function baseWrite(
  amount: number,
  validFrom: string,
  overrides: Partial<HistoryWrite> = {}
): HistoryWrite {
  return {
    variant_id: "variant_1",
    price_set_id: "pset_1",
    currency_code: "eur",
    amount,
    source: "base",
    price_list_id: null,
    valid_from: validFrom,
    valid_to: null,
    ...overrides,
  }
}

function batch(now: Date, changes: Partial<ApplyHistoryInput>): ApplyHistoryInput {
  return { ...emptyApplyInput(now), ...changes }
}

async function allRows(service: OmnibusModuleService) {
  const rows = await service.listOmnibusPriceEntries({}, { take: 1000, order: { valid_from: "ASC" } })
  return rows.map((row) => ({
    variant_id: row.variant_id,
    currency_code: row.currency_code,
    source: row.source,
    price_list_id: row.price_list_id,
    amount: Number(row.amount),
    valid_from: new Date(row.valid_from).toISOString(),
    valid_to: row.valid_to ? new Date(row.valid_to).toISOString() : null,
  }))
}

moduleIntegrationTestRunner<OmnibusModuleService>({
  moduleName: OMNIBUS_MODULE,
  resolve: path.join(__dirname, "../../src/modules/omnibus"),
  pathToMigrations: path.join(__dirname, "../../src/modules/omnibus/migrations"),
  testSuite: ({ service }) => {
    describe("options", () => {
      it("applies defaults", async () => {
        expect(await service.getOptions()).toMatchObject({
          timeZone: "Europe/Warsaw",
          windowDays: 30,
          currencies: null,
        })
      })
    })

    describe("applyHistory", () => {
      it("records a first price, ignores the same amount and closes on a change", async () => {
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [baseWrite(100, "2026-03-01T00:00:00.000Z")],
        }))
        await service.applyHistory(batch(at("2026-03-05T00:00:00Z"), {
          writes: [baseWrite(100, "2026-03-05T00:00:00.000Z")],
        }))
        await service.applyHistory(batch(NOW, {
          writes: [baseWrite(80, NOW.toISOString())],
        }))

        expect(await allRows(service)).toEqual([
          expect.objectContaining({
            amount: 100,
            valid_from: "2026-03-01T00:00:00.000Z",
            valid_to: NOW.toISOString(),
          }),
          expect.objectContaining({ amount: 80, valid_from: NOW.toISOString(), valid_to: null }),
        ])
      })

      it("returns history per variant as numbers, oldest first", async () => {
        await service.applyHistory(batch(NOW, {
          writes: [
            baseWrite(19.99, "2026-03-01T00:00:00.000Z"),
            baseWrite(5, "2026-03-01T00:00:00.000Z", { variant_id: "variant_2", price_set_id: "pset_2" }),
          ],
        }))
        const history = await service.listHistory({
          variant_ids: ["variant_1", "variant_2", "variant_3"],
          currency_code: "EUR",
        })
        expect(history.variant_1).toEqual([
          { amount: 19.99, valid_from: at("2026-03-01T00:00:00Z"), valid_to: null, source: "base" },
        ])
        expect(history.variant_2?.[0]?.amount).toBe(5)
        expect(history.variant_3).toEqual([])
      })

      it("S8: records a future price list row and the base price stays open", async () => {
        await service.applyHistory(batch(NOW, {
          writes: [
            baseWrite(100, "2026-03-01T00:00:00.000Z"),
            baseWrite(80, "2026-04-01T00:00:00.000Z", {
              source: "price_list",
              price_list_id: "plist_1",
              valid_to: "2026-04-10T00:00:00.000Z",
            }),
          ],
        }))
        const rows = await allRows(service)
        expect(rows.filter((row) => row.valid_to === null)).toHaveLength(1)
        expect(rows).toContainEqual(
          expect.objectContaining({
            price_list_id: "plist_1",
            valid_from: "2026-04-01T00:00:00.000Z",
            valid_to: "2026-04-10T00:00:00.000Z",
          })
        )
      })

      it("S10: closes every open row of a removed price list", async () => {
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [
            baseWrite(80, "2026-03-01T00:00:00.000Z", { source: "price_list", price_list_id: "plist_1" }),
            baseWrite(40, "2026-03-01T00:00:00.000Z", {
              variant_id: "variant_2",
              price_set_id: "pset_2",
              source: "price_list",
              price_list_id: "plist_1",
            }),
          ],
        }))
        await service.applyHistory(batch(NOW, { close_price_list_ids: ["plist_1"] }))
        const rows = await allRows(service)
        expect(rows.every((row) => row.valid_to === NOW.toISOString())).toBe(true)
      })

      it("closes list rows for variants and currencies the list no longer prices", async () => {
        const listWrite = { source: "price_list" as const, price_list_id: "plist_1" }
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [
            baseWrite(80, "2026-03-01T00:00:00.000Z", listWrite),
            baseWrite(340, "2026-03-01T00:00:00.000Z", { ...listWrite, currency_code: "pln" }),
          ],
        }))
        await service.applyHistory(batch(NOW, {
          retain_price_lists: [
            { price_list_id: "plist_1", keep: [{ variant_id: "variant_1", currency_code: "eur" }] },
          ],
        }))
        const rows = await allRows(service)
        expect(rows.find((row) => row.currency_code === "eur")?.valid_to).toBeNull()
        expect(rows.find((row) => row.currency_code === "pln")?.valid_to).toBe(NOW.toISOString())
      })

      it("closes the base row of a currency that lost its base price", async () => {
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [
            baseWrite(100, "2026-03-01T00:00:00.000Z"),
            baseWrite(430, "2026-03-01T00:00:00.000Z", { currency_code: "pln" }),
          ],
        }))
        await service.applyHistory(batch(NOW, {
          close_base: [{ variant_id: "variant_1", currency_codes: ["pln"] }],
        }))
        const rows = await allRows(service)
        expect(rows.find((row) => row.currency_code === "eur")?.valid_to).toBeNull()
        expect(rows.find((row) => row.currency_code === "pln")?.valid_to).toBe(NOW.toISOString())
      })

      it("closes every row of a deleted variant", async () => {
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [baseWrite(100, "2026-03-01T00:00:00.000Z")],
        }))
        await service.applyHistory(batch(NOW, { close_variant_ids: ["variant_1"] }))
        expect((await allRows(service))[0]?.valid_to).toBe(NOW.toISOString())
      })

      it("skips an opening row when the currency already has history", async () => {
        await service.applyHistory(batch(at("2026-03-01T00:00:00Z"), {
          writes: [baseWrite(100, "2026-03-01T00:00:00.000Z")],
        }))
        await service.applyHistory(batch(NOW, {
          writes: [baseWrite(90, NOW.toISOString(), { only_if_empty: true })],
        }))
        const rows = await allRows(service)
        expect(rows).toHaveLength(1)
        expect(rows[0]?.amount).toBe(100)
      })

      it("S16: concurrent batches leave one open row per key and no overlap", async () => {
        const amounts = [100, 90, 80, 70, 60, 50, 40, 30]
        await Promise.all(
          amounts.map((amount, index) =>
            service.applyHistory(
              batch(new Date(NOW.getTime() + index * 1000), {
                writes: [baseWrite(amount, new Date(NOW.getTime() + index * 1000).toISOString())],
              })
            )
          )
        )
        const rows = await allRows(service)
        expect(rows.filter((row) => row.valid_to === null)).toHaveLength(1)
        for (let i = 0; i < rows.length; i += 1) {
          for (let j = i + 1; j < rows.length; j += 1) {
            const left = rows[i]!
            const right = rows[j]!
            const start = Math.max(Date.parse(left.valid_from), Date.parse(right.valid_from))
            const end = Math.min(
              left.valid_to ? Date.parse(left.valid_to) : Infinity,
              right.valid_to ? Date.parse(right.valid_to) : Infinity
            )
            expect(start < end).toBe(false)
          }
        }
      })

      it("the database rejects a second open row for one key", async () => {
        const row = {
          variant_id: "variant_1",
          price_set_id: "pset_1",
          currency_code: "eur",
          amount: 100,
          source: "base" as const,
          price_list_id: null,
          valid_from: at("2026-03-01T00:00:00Z"),
          valid_to: null,
        }
        await service.createOmnibusPriceEntries(row)
        await expect(service.createOmnibusPriceEntries({ ...row, amount: 90 })).rejects.toThrow()
      })
    })
  },
})
