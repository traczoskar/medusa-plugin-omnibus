import { planOpeningRows } from "../src/lib/opening"
import { orderHistoryWrites } from "../src/lib/order-writes"
import { at } from "./helpers"

describe("planOpeningRows", () => {
  const now = at("2026-03-10T12:00:00Z")

  it("opens one row per variant and currency without history, starting now", () => {
    expect(
      planOpeningRows({
        now,
        variants: [
          {
            id: "variant_1",
            price_set_id: "pset_1",
            recorded_currencies: ["EUR"],
            base_prices: [
              { amount: 100, currency_code: "eur" },
              { amount: 430, currency_code: "pln" },
            ],
          },
          {
            id: "variant_2",
            price_set_id: null,
            recorded_currencies: [],
            base_prices: [{ amount: 50, currency_code: "eur" }],
          },
        ],
      })
    ).toEqual([
      {
        variant_id: "variant_1",
        price_set_id: "pset_1",
        amount: 430,
        currency_code: "pln",
        source: "base",
        price_list_id: null,
        valid_from: "2026-03-10T12:00:00.000Z",
        valid_to: null,
        only_if_empty: true,
      },
    ])
  })
})

describe("orderHistoryWrites", () => {
  it("sorts by variant id without reordering the writes of one variant", () => {
    const writes = [
      { variant_id: "variant_b", n: 1 },
      { variant_id: "variant_a", n: 2 },
      { variant_id: "variant_b", n: 3 },
    ]
    expect(orderHistoryWrites(writes).map((write) => write.n)).toEqual([2, 1, 3])
    expect(writes.map((write) => write.n)).toEqual([1, 2, 3])
  })
})
