import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types"
import { Button, Container, Drawer, Heading, Table, Text } from "@medusajs/ui"

import { formatDateTime, formatMoney } from "../lib/format"
import { PriceStatus } from "../lib/price-status"
import type { ProductResponse, VariantPrice } from "../lib/types"
import { useAdminGet } from "../lib/use-admin-get"

type Row = {
  variantId: string
  variantTitle: string
  price: VariantPrice
}

function ReferenceCell({ price }: { price: VariantPrice }) {
  if (!price.reference) return <Text size="small">-</Text>
  return (
    <div className="flex flex-col">
      <Text size="small">{formatMoney(price.reference.amount, price.currency_code)}</Text>
      {price.reference.label === "partial_window" && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          history shorter than the window
        </Text>
      )}
    </div>
  )
}

function CurrentCell({ price }: { price: VariantPrice }) {
  const count = price.promotions.length
  return (
    <div className="flex flex-col">
      <Text size="small">{formatMoney(price.current_amount, price.currency_code)}</Text>
      {count > 0 && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {count === 1 ? "with a promotion" : `with ${count} promotions`}, list price{" "}
          {formatMoney(price.catalog_amount, price.currency_code)}
        </Text>
      )}
    </div>
  )
}

function StepsDrawer({ row, windowDays }: { row: Row; windowDays: number }) {
  const { price } = row
  return (
    <Drawer>
      <Drawer.Trigger asChild>
        <Button size="small" variant="transparent">
          History
        </Button>
      </Drawer.Trigger>
      <Drawer.Content>
        <Drawer.Header>
          <Drawer.Title>
            {row.variantTitle} - {price.currency_code.toUpperCase()}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Text size="small" className="text-ui-fg-subtle">
            Prices customers paid from the start of the {windowDays}-day window of the current
            price. The lowest one before the current price started is the reference.
          </Text>
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>From</Table.HeaderCell>
                <Table.HeaderCell>To</Table.HeaderCell>
                <Table.HeaderCell className="text-right">Price</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {[...price.steps].reverse().map((step) => (
                <Table.Row key={step.from}>
                  <Table.Cell>{formatDateTime(step.from)}</Table.Cell>
                  <Table.Cell>{step.to ? formatDateTime(step.to) : "now"}</Table.Cell>
                  <Table.Cell className="text-right">
                    {formatMoney(step.amount, price.currency_code)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </Drawer.Body>
      </Drawer.Content>
    </Drawer>
  )
}

const OmnibusProductPricesWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { data, error, errorStatus, loading } = useAdminGet<ProductResponse>(
    `/admin/omnibus/products/${product.id}`
  )
  const rows: Row[] = (data?.variants ?? []).flatMap((variant) =>
    variant.prices.map((price) => ({
      variantId: variant.id,
      variantTitle: variant.title ?? variant.id,
      price,
    }))
  )
  const windowDays = data?.window_days ?? 30
  // 404: the admin views are turned off in the plugin options.
  if (errorStatus === 404) return null

  return (
    <Container className="divide-y p-0">
      <div className="flex flex-col gap-y-1 px-6 py-4">
        <Heading level="h2">Omnibus prices</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          Lowest price of the {windowDays} days before each current price, from the recorded
          history. Prices of the whole currency only, with recorded promotions.
        </Text>
      </div>
      {loading && !data ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
          Loading...
        </Text>
      ) : error ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-error">
          Could not load the price history: {error}
        </Text>
      ) : data?.excluded ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
          Left out by the plugin options (excludeProductTags or excludeGiftCards): no history is
          recorded, and the store route leaves its variants out.
        </Text>
      ) : rows.length === 0 ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
          No recorded prices yet. They appear after the next price change or full sync.
        </Text>
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Variant</Table.HeaderCell>
              <Table.HeaderCell>Price now</Table.HeaderCell>
              <Table.HeaderCell>Regular</Table.HeaderCell>
              <Table.HeaderCell className="whitespace-nowrap">
                Lowest in {windowDays} days
              </Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={`${row.variantId}-${row.price.currency_code}`}>
                <Table.Cell className="whitespace-nowrap">
                  <div className="flex flex-col">
                    <Text size="small">{row.variantTitle}</Text>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {row.price.currency_code.toUpperCase()}
                    </Text>
                  </div>
                </Table.Cell>
                <Table.Cell>
                  <CurrentCell price={row.price} />
                </Table.Cell>
                <Table.Cell>
                  {row.price.on_sale ? (
                    <span className="line-through">
                      {formatMoney(row.price.regular_amount, row.price.currency_code)}
                    </span>
                  ) : (
                    formatMoney(row.price.regular_amount, row.price.currency_code)
                  )}
                </Table.Cell>
                <Table.Cell>
                  <ReferenceCell price={row.price} />
                </Table.Cell>
                <Table.Cell className="whitespace-nowrap">
                  <PriceStatus price={row.price} />
                </Table.Cell>
                <Table.Cell className="text-right">
                  <StepsDrawer row={row} windowDays={windowDays} />
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
    </Container>
  )
}

export const config = defineWidgetConfig({
  zone: "product.details.after",
})

export default OmnibusProductPricesWidget
