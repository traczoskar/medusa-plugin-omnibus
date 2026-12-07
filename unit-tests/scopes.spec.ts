import type { CatalogPriceList } from "../src/lib/prices"
import {
  desiredBaseRows,
  desiredPriceListRows,
  inScope,
  lockKeys,
  mergeScopes,
  scopeLockName,
} from "../src/lib/scopes"
import { at, price } from "./helpers"

describe("inScope", () => {
  const base = { variant_id: "v1", currency_code: "eur", price_list_id: null, region_id: null }
  const list = { variant_id: "v1", currency_code: "eur", price_list_id: "pl_1", region_id: null }

  it("matches base rows, list rows and every row of a variant", () => {
    expect(inScope(base, { kind: "base", variant_id: "v1" })).toBe(true)
    expect(inScope(list, { kind: "base", variant_id: "v1" })).toBe(false)
    expect(inScope(list, { kind: "variant", variant_id: "v1" })).toBe(true)
    expect(inScope(list, { kind: "price_list", price_list_id: "pl_1", variant_ids: null })).toBe(true)
    expect(inScope(list, { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v2"] })).toBe(false)
  })
})

describe("mergeScopes", () => {
  it("lets a variant scope replace the base scope of the same variant", () => {
    expect(
      mergeScopes([
        { kind: "base", variant_id: "v1" },
        { kind: "variant", variant_id: "v1" },
        { kind: "base", variant_id: "v1" },
      ])
    ).toEqual([{ kind: "variant", variant_id: "v1" }])
  })

  it("merges price list scopes, a full list winning", () => {
    expect(
      mergeScopes([
        { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v2"] },
        { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v1"] },
        { kind: "price_list", price_list_id: "pl_2", variant_ids: ["v1"] },
        { kind: "price_list", price_list_id: "pl_2", variant_ids: null },
      ])
    ).toEqual([
      { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v1", "v2"] },
      { kind: "price_list", price_list_id: "pl_2", variant_ids: null },
    ])
  })
})

describe("lockKeys", () => {
  it("prefixes, dedupes and sorts the keys so every caller locks in one order", () => {
    expect(
      lockKeys([
        { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v2"] },
        { kind: "variant", variant_id: "v2" },
        { kind: "base", variant_id: "v1" },
        { kind: "base", variant_id: "v2" },
      ])
    ).toEqual([
      "medusa-plugin-omnibus:price-list:pl_1",
      "medusa-plugin-omnibus:variant:v1",
      "medusa-plugin-omnibus:variant:v2",
    ])
  })
})

describe("scopeLockName", () => {
  it("shares one lock between a variant's base rows and its deletion", () => {
    expect(scopeLockName({ kind: "base", variant_id: "v1" })).toBe(
      scopeLockName({ kind: "variant", variant_id: "v1" })
    )
    expect(scopeLockName({ kind: "price_list", price_list_id: "pl_1", variant_ids: null })).toBe(
      "price-list:pl_1"
    )
  })
})

describe("desiredBaseRows", () => {
  it("wants the base unit price of each tracked currency, from now", () => {
    const rows = desiredBaseRows(
      {
        id: "v1",
        product_id: "prod_1",
        price_set_id: "pset_1",
        prices: [
          price({ amount: 100 }),
          price({ amount: 70, price_list_id: "pl_1" }),
          price({ amount: 90, min_quantity: 5 }),
          price({ amount: 120, currency_code: "usd" }),
        ],
      },
      ["eur"]
    )
    expect(rows).toEqual([
      {
        variant_id: "v1",
        currency_code: "eur",
        price_list_id: null,
        region_id: null,
        product_id: "prod_1",
        source: "base",
        amount: 100,
        valid_from: null,
        valid_to: null,
      },
    ])
  })

  it("wants nothing for a variant without a price set", () => {
    expect(desiredBaseRows(
        { id: "v1", product_id: "prod_1", price_set_id: null, prices: [price()] },
        ["eur"]
      )).toEqual([])
  })
})

describe("desiredPriceListRows", () => {
  const list: CatalogPriceList = {
    id: "pl_1",
    type: "sale",
    status: "active",
    starts_at: at("2026-03-15T00:00:00Z"),
    ends_at: at("2026-03-31T00:00:00Z"),
    rules_count: 0,
    prices: [
      price({ amount: 70, price_list_id: "pl_1", price_set_id: "pset_1" }),
      price({ amount: 60, price_list_id: "pl_1", price_set_id: "pset_2" }),
      price({ amount: 50, price_list_id: "pl_1", price_set_id: "pset_orphan" }),
    ],
  }
  const ownerByPriceSet = new Map([
    ["pset_1", { variant_id: "v1", product_id: "prod_1" }],
    ["pset_2", { variant_id: "v2", product_id: "prod_1" }],
  ])
  const settings = {
    ownerByPriceSet,
    priceListTypes: ["sale", "override"] as const,
    currencies: ["eur"],
  }

  it("S8: wants each variant's list price over the list's dates", () => {
    const rows = desiredPriceListRows({
      ...settings,
      list,
      scope: { kind: "price_list", price_list_id: "pl_1", variant_ids: null },
    })
    expect(rows).toEqual([
      expect.objectContaining({
        variant_id: "v1",
        price_list_id: "pl_1",
        product_id: "prod_1",
        source: "sale",
        amount: 70,
        valid_from: at("2026-03-15T00:00:00Z"),
        valid_to: at("2026-03-31T00:00:00Z"),
      }),
      expect.objectContaining({ variant_id: "v2", amount: 60 }),
    ])
  })

  it("wants only the variants of a partial scope", () => {
    const rows = desiredPriceListRows({
      ...settings,
      list,
      scope: { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v2"] },
    })
    expect(rows.map((row) => row.variant_id)).toEqual(["v2"])
  })

  it("S10, S11: wants nothing from a missing, draft or rule-limited list", () => {
    const scope = { kind: "price_list" as const, price_list_id: "pl_1", variant_ids: null }
    expect(desiredPriceListRows({ ...settings, list: null, scope })).toEqual([])
    expect(desiredPriceListRows({ ...settings, list: { ...list, status: "draft" }, scope })).toEqual([])
    expect(desiredPriceListRows({ ...settings, list: { ...list, rules_count: 1 }, scope })).toEqual([])
  })
})
