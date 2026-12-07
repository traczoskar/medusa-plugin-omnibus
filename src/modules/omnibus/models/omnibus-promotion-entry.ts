import { model } from "@medusajs/framework/utils"

/**
 * One discount of one promotion on one product over `[valid_from, valid_to)`:
 * a percentage, or a fixed amount in `currency_code`. A percentage without a
 * currency applies in every currency. The discount applies on top of the
 * recorded prices of the product's variants (see `effectiveTimeline`).
 *
 * The key is the promotion and the product; a partial unique index keeps
 * one open row per key. Medusa appends `deleted_at IS NULL` to each `where`.
 */
const OmnibusPromotionEntry = model
  .define("omnibus_promotion_entry", {
    id: model.id({ prefix: "ompromo" }).primaryKey(),
    promotion_id: model.text(),
    campaign_id: model.text().nullable(),
    product_id: model.text(),
    currency_code: model.text().nullable(),
    type: model.enum(["percentage", "fixed"]),
    value: model.bigNumber(),
    valid_from: model.dateTime(),
    valid_to: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_omnibus_promotion_entry_one_open",
      on: ["promotion_id", "product_id"],
      unique: true,
      where: "valid_to IS NULL",
    },
    {
      name: "IDX_omnibus_promotion_entry_product",
      on: ["product_id", "valid_from"],
    },
    {
      name: "IDX_omnibus_promotion_entry_promotion",
      on: ["promotion_id"],
    },
    {
      name: "IDX_omnibus_promotion_entry_campaign",
      on: ["campaign_id"],
    },
  ])

export default OmnibusPromotionEntry
