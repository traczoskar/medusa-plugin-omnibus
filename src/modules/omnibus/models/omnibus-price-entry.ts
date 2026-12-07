import { model } from "@medusajs/framework/utils"

import { HISTORY_SOURCES } from "../../../lib/types"

/**
 * One unit price of one variant in one currency over `[valid_from, valid_to)`.
 *
 * A history key is the variant, the currency, the price list (null for the
 * base price) and the region (null for the price of the whole currency). A
 * unique index allows any number of nulls, so one partial unique index per
 * null pattern keeps one open row per key. Medusa appends
 * `deleted_at IS NULL` to each `where`.
 */
const OmnibusPriceEntry = model
  .define("omnibus_price_entry", {
    id: model.id({ prefix: "omph" }).primaryKey(),
    variant_id: model.text(),
    product_id: model.text(),
    currency_code: model.text(),
    price_list_id: model.text().nullable(),
    region_id: model.text().nullable(),
    amount: model.bigNumber(),
    source: model.enum([...HISTORY_SOURCES]),
    valid_from: model.dateTime(),
    valid_to: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_omnibus_price_entry_one_open_base",
      on: ["variant_id", "currency_code"],
      unique: true,
      where: "price_list_id IS NULL AND region_id IS NULL AND valid_to IS NULL",
    },
    {
      name: "IDX_omnibus_price_entry_one_open_base_region",
      on: ["variant_id", "currency_code", "region_id"],
      unique: true,
      where: "price_list_id IS NULL AND region_id IS NOT NULL AND valid_to IS NULL",
    },
    {
      name: "IDX_omnibus_price_entry_one_open_list",
      on: ["variant_id", "currency_code", "price_list_id"],
      unique: true,
      where: "price_list_id IS NOT NULL AND region_id IS NULL AND valid_to IS NULL",
    },
    {
      name: "IDX_omnibus_price_entry_one_open_list_region",
      on: ["variant_id", "currency_code", "price_list_id", "region_id"],
      unique: true,
      where: "price_list_id IS NOT NULL AND region_id IS NOT NULL AND valid_to IS NULL",
    },
    {
      name: "IDX_omnibus_price_entry_variant_currency",
      on: ["variant_id", "currency_code", "valid_from"],
    },
    {
      name: "IDX_omnibus_price_entry_product",
      on: ["product_id", "variant_id"],
    },
    {
      name: "IDX_omnibus_price_entry_price_list",
      on: ["price_list_id", "variant_id"],
      where: "price_list_id IS NOT NULL",
    },
  ])

export default OmnibusPriceEntry
