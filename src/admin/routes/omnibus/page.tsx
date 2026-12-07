import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Button, Container, Heading, Table, Text, toast } from "@medusajs/ui"
import { useState } from "react"
import { Link } from "react-router-dom"

import { formatMoney } from "../../lib/format"
import { OmnibusIcon } from "../../lib/omnibus-icon"
import { PromotionsSection } from "../../lib/promotions-section"
import { sdk } from "../../lib/sdk"
import type { ReportResponse } from "../../lib/types"
import { useAdminGet } from "../../lib/use-admin-get"

function SyncButton() {
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try {
      const { status } = await sdk.client.fetch<{ status: string }>("/admin/omnibus/reconcile", {
        method: "POST",
      })
      toast.success(
        status === "started" ? "Full sync started" : "A full sync is already running",
        { description: "Reload the report in a minute to see its result." }
      )
    } catch (error) {
      toast.error("Could not start the full sync", {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button size="small" variant="secondary" isLoading={busy} onClick={start}>
      Run full sync
    </Button>
  )
}

const OmnibusReportPage = () => {
  const { data, error, errorStatus, loading, reload } =
    useAdminGet<ReportResponse>("/admin/omnibus/report")

  if (errorStatus === 404) {
    return (
      <Container className="flex flex-col gap-y-1 px-6 py-4">
        <Heading level="h1">Omnibus report</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          The Omnibus admin views are turned off in the plugin options (admin: false).
        </Text>
      </Container>
    )
  }

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <div className="flex items-start justify-between gap-x-4 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Heading level="h1">Omnibus report</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              Variants on sale now, through a sale price list or a promotion, whose regular price,
              the one storefronts usually cross out, is above the lowest price of the window. A
              discount computed from that price overstates the reduction. Show the reference
              price instead, or compute the discount from it.
            </Text>
          </div>
          <div className="flex shrink-0 gap-x-2">
            <Button size="small" variant="secondary" onClick={reload}>
              Reload
            </Button>
            <SyncButton />
          </div>
        </div>
        {loading && !data ? (
          <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
            Loading...
          </Text>
        ) : error ? (
          <Text size="small" className="px-6 py-4 text-ui-fg-error">
            Could not load the report: {error}
          </Text>
        ) : data ? (
          <>
            <Text size="small" className="px-6 py-4">
              Checked {data.checked} reduced {data.checked === 1 ? "price" : "prices"}.{" "}
              {data.issues.length === 0
                ? "No crossed-out price is above the reference."
                : `${data.issues.length} need a look.`}
            </Text>
            {data.issues.length > 0 && (
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Product</Table.HeaderCell>
                    <Table.HeaderCell>Variant</Table.HeaderCell>
                    <Table.HeaderCell>Sale price</Table.HeaderCell>
                    <Table.HeaderCell>Regular price</Table.HeaderCell>
                    <Table.HeaderCell>Lowest in the window</Table.HeaderCell>
                    <Table.HeaderCell>Overstated by</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data.issues.map((issue) => (
                    <Table.Row key={`${issue.variant_id}-${issue.currency_code}`}>
                      <Table.Cell>
                        {issue.product_id ? (
                          <Link
                            to={`/products/${issue.product_id}`}
                            className="text-ui-fg-interactive hover:text-ui-fg-interactive-hover"
                          >
                            {issue.product_title ?? issue.product_id}
                          </Link>
                        ) : (
                          "-"
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex flex-col">
                          <Text size="small">{issue.variant_title ?? issue.variant_id}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {issue.currency_code.toUpperCase()}
                            {issue.sku ? ` - ${issue.sku}` : ""}
                          </Text>
                        </div>
                      </Table.Cell>
                      <Table.Cell>{formatMoney(issue.current_amount, issue.currency_code)}</Table.Cell>
                      <Table.Cell>
                        <span className="line-through">
                          {formatMoney(issue.regular_amount, issue.currency_code)}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        {formatMoney(issue.reference.amount, issue.currency_code)}
                      </Table.Cell>
                      <Table.Cell>
                        {formatMoney(
                          issue.regular_amount - issue.reference.amount,
                          issue.currency_code
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            )}
          </>
        ) : null}
      </Container>
      <PromotionsSection />
    </div>
  )
}

export const config = defineRouteConfig({
  label: "Omnibus",
  icon: OmnibusIcon,
})

export default OmnibusReportPage
