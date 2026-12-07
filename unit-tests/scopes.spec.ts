import fc from "fast-check"

import type { CatalogPriceList } from "../src/lib/prices"
import {
  desiredBaseRows,
  desiredPriceListRows,
  lockKeys,
  mergeScopes,
  ownedRowsFilter,
  scopeLockName,
  scopesOwn,
  type HistoryKey,
  type HistoryScope,
  type RowCondition,
} from "../src/lib/scopes"
import { at, inScope, price } from "./helpers"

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

describe("ownedRowsFilter", () => {
  const variantArb = fc.constantFrom("v1", "v2", "v3")
  const scopeArb: fc.Arbitrary<HistoryScope> = fc.oneof(
    variantArb.map((id) => ({ kind: "base" as const, variant_id: id })),
    variantArb.map((id) => ({ kind: "variant" as const, variant_id: id })),
    fc
      .record({
        price_list_id: fc.constantFrom("pl_1", "pl_2"),
        variant_ids: fc.option(fc.uniqueArray(variantArb, { minLength: 1, maxLength: 3 }), {
          nil: null,
        }),
      })
      .map((scope) => ({ kind: "price_list" as const, ...scope }))
  )
  const keyArb: fc.Arbitrary<HistoryKey> = fc.record({
    variant_id: variantArb,
    currency_code: fc.constant("eur"),
    price_list_id: fc.constantFrom(null, "pl_1", "pl_2"),
    region_id: fc.constantFrom(null, "reg_1"),
  })

  /** How the database reads a condition: a list is IN, null is IS NULL, a missing field matches anything. */
  function matches(filter: { $or: RowCondition[] }, key: HistoryKey): boolean {
    return filter.$or.some(
      (condition) =>
        (condition.variant_id === undefined || condition.variant_id.includes(key.variant_id)) &&
        (condition.price_list_id === undefined || condition.price_list_id === key.price_list_id)
    )
  }

  it("N8: selects exactly the rows inScope gives the scopes", () => {
    fc.assert(
      fc.property(fc.array(scopeArb, { minLength: 1, maxLength: 6 }), keyArb, (scopes, key) => {
        expect(matches(ownedRowsFilter(scopes), key)).toBe(
          scopes.some((scope) => inScope(key, scope))
        )
      }),
      { numRuns: 2000 }
    )
  })

  it("scopesOwn owns exactly the keys some scope owns", () => {
    fc.assert(
      fc.property(fc.array(scopeArb, { maxLength: 6 }), keyArb, (scopes, key) => {
        expect(scopesOwn(scopes)(key)).toBe(scopes.some((scope) => inScope(key, scope)))
      }),
      { numRuns: 2000 }
    )
  })

  it("merges the conditions of scopes with the same price list", () => {
    expect(
      ownedRowsFilter([
        { kind: "base", variant_id: "v1" },
        { kind: "base", variant_id: "v2" },
        { kind: "variant", variant_id: "v3" },
        { kind: "price_list", price_list_id: "pl_1", variant_ids: ["v1"] },
        { kind: "price_list", price_list_id: "pl_1", variant_ids: null },
      ])
    ).toEqual({
      $or: [
        { variant_id: ["v1", "v2"], price_list_id: null },
        { variant_id: ["v3"] },
        { price_list_id: "pl_1" },
      ],
    })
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
