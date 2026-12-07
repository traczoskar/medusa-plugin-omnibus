import { loadPriceListScopes, loadVariants } from "../src/workflows/steps/catalog"
import type { Query } from "../src/utils/query"

/** A Query that answers every read with the same records. */
function queryReturning(data: unknown[]): Query {
  return { graph: async () => ({ data, metadata: undefined }) } as unknown as Query
}

const list = {
  id: "plist_1",
  type: "sale",
  status: "active",
  starts_at: null,
  ends_at: "2026-04-01T00:00:00.000Z",
  rules_count: 0,
}

describe("loadPriceListScopes", () => {
  it("reads absent dates as null and present ones as dates", async () => {
    const { lists } = await loadPriceListScopes(
      queryReturning([list]),
      [{ kind: "price_list", price_list_id: "plist_1", variant_ids: null }],
      ["sale", "override"]
    )
    expect(lists.get("plist_1")).toEqual({
      ...list,
      ends_at: new Date("2026-04-01T00:00:00.000Z"),
      prices: [],
    })
  })

  it("S35: drops a list with a date it cannot read", async () => {
    const { lists } = await loadPriceListScopes(
      queryReturning([
        { ...list, id: "plist_bad_start", starts_at: "not a date" },
        { ...list, id: "plist_bad_end", ends_at: {} },
        { ...list, id: "plist_ok" },
      ]),
      ["plist_bad_start", "plist_bad_end", "plist_ok"].map((id) => ({
        kind: "price_list" as const,
        price_list_id: id,
        variant_ids: null,
      })),
      ["sale", "override"]
    )
    expect([...lists.keys()]).toEqual(["plist_ok"])
  })
})

it("reads no prices of a list it does not record", async () => {
  const entities: string[] = []
  const query = {
    graph: async ({ entity }: { entity: string }) => {
      entities.push(entity)
      return { data: entity === "price_list" ? [{ ...list, rules_count: 1 }] : [] }
    },
  } as unknown as Query
  const { lists } = await loadPriceListScopes(
    query,
    [{ kind: "price_list", price_list_id: "plist_1", variant_ids: null }],
    ["sale", "override"]
  )
  expect(lists.get("plist_1")!.prices).toEqual([])
  expect(entities).toEqual(["price_list"])
})

describe("loadVariants", () => {
  const price = {
    amount: 100,
    currency_code: "EUR",
    min_quantity: null,
    price_list_id: null,
    price_set_id: "pset_1",
    rules_count: 0,
    price_rules: [],
  }

  it("normalizes prices and reads the region of a region price", async () => {
    const [variant] = await loadVariants(
      queryReturning([
        {
          id: "variant_1",
          product_id: "prod_1",
          price_set: { id: "pset_1" },
          prices: [
            price,
            {
              ...price,
              amount: 90,
              rules_count: 1,
              price_rules: [{ attribute: "region_id", operator: "eq", value: "reg_1" }],
            },
          ],
        },
      ]),
      ["variant_1"]
    )
    expect(variant!.prices.map((entry) => [entry.currency_code, entry.amount, entry.region_id])).toEqual([
      ["eur", 100, null],
      ["eur", 90, "reg_1"],
    ])
  })

  it("drops a price it cannot read safely", async () => {
    const [variant] = await loadVariants(
      queryReturning([
        {
          id: "variant_1",
          product_id: "prod_1",
          price_set: { id: "pset_1" },
          prices: [
            { ...price, min_quantity: "many" },
            { ...price, amount: "abc" },
            { ...price, rules_count: -1 },
            { ...price, currency_code: "" },
          ],
        },
      ]),
      ["variant_1"]
    )
    expect(variant!.prices).toEqual([])
  })
})
