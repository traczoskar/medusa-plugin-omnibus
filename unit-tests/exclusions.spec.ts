import { exclusionOf, excludesAny, isExcluded } from "../src/lib/exclusions"
import { noHistoryChanges, syncResultOf } from "../src/lib/plan"
import { at } from "./helpers"

describe("exclusions", () => {
  const plain = { is_giftcard: false, tag_values: ["summer"] }

  it("leaves out nothing by default", () => {
    const exclusion = exclusionOf({ excludeProductTags: [], excludeGiftCards: false })
    expect(excludesAny(exclusion)).toBe(false)
    expect(isExcluded({ is_giftcard: true, tag_values: ["no-omnibus"] }, exclusion)).toBe(false)
  })

  it("leaves out products with a listed tag value", () => {
    const exclusion = exclusionOf({ excludeProductTags: ["no-omnibus"], excludeGiftCards: false })
    expect(excludesAny(exclusion)).toBe(true)
    expect(isExcluded({ ...plain, tag_values: ["summer", "no-omnibus"] }, exclusion)).toBe(true)
    expect(isExcluded(plain, exclusion)).toBe(false)
  })

  it("leaves out gift cards when asked", () => {
    const exclusion = exclusionOf({ excludeProductTags: [], excludeGiftCards: true })
    expect(isExcluded({ ...plain, is_giftcard: true }, exclusion)).toBe(true)
    expect(isExcluded(plain, exclusion)).toBe(false)
  })
})

describe("syncResultOf", () => {
  it("counts the changes and lists the products they touch, once and sorted", () => {
    const rows = [
      { id: "row_1", product_id: "prod_b" },
      { id: "row_2", product_id: "prod_a" },
      { id: "row_3", product_id: "prod_c" },
      { id: "row_4", product_id: "prod_d" },
    ]
    const result = syncResultOf(
      {
        drop: ["row_1"],
        end: [{ id: "row_2", valid_to: at("2026-12-01T00:00:00Z") }],
        extend: [{ id: "row_3", valid_to: null }],
        create: [{ product_id: "prod_a" }, { product_id: "prod_e" }],
      },
      rows
    )
    expect(result).toEqual({
      dropped: 1,
      ended: 1,
      extended: 1,
      created: 2,
      product_ids: ["prod_a", "prod_b", "prod_c", "prod_e"],
    })
  })

  it("lists no product when nothing changed", () => {
    expect(
      syncResultOf({ drop: [], end: [], extend: [], create: [] }, [{ id: "row_1", product_id: "prod_a" }])
    ).toEqual(noHistoryChanges())
  })
})
