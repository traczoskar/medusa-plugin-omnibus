import { StatusBadge, Tooltip } from "@medusajs/ui"

import type { VariantPrice } from "./types"

/** Whether a sale applies and whether its crossed-out price is above the reference. */
export function PriceStatus({ price }: { price: VariantPrice }) {
  if (price.issue === "regular_above_reference") {
    return (
      <Tooltip content="The regular price is above the lowest price of the window. A discount shown against it overstates the reduction.">
        <StatusBadge color="red">Check reduction</StatusBadge>
      </Tooltip>
    )
  }
  if (price.on_sale) return <StatusBadge color="green">On sale</StatusBadge>
  return <StatusBadge color="grey">Regular price</StatusBadge>
}
