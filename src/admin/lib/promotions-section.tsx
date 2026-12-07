import { Container, Heading, StatusBadge, Table, Text, Tooltip } from "@medusajs/ui"

import { formatDateTime } from "./format"
import type { Promotion, PromotionSkip, PromotionsResponse } from "./types"
import { useAdminGet } from "./use-admin-get"

const SKIP_LABELS: Record<PromotionSkip, string> = {
  inactive: "Is not active",
  code: "Its code is not in promotionCodes and its metadata does not set omnibus_public",
  buyget: "Buy X get Y depends on the cart",
  shipping: "Discounts shipping, not products",
  cart_rules: "Has conditions on the cart or the customer",
  customer_budget: "Campaign budget per customer",
  target_rules: "Has a target rule the plugin cannot evaluate",
  fixed_across: "Spreads a fixed amount across the cart",
  once: "Applies once per cart",
  fixed_tax: "Fixed amount with another tax setting than the prices",
  no_value: "Has no discount value",
  used_up: "Its limit or budget is used up",
}

function runsOf(promotion: Promotion): string {
  if (!promotion.starts_at && !promotion.ends_at) return "No end"
  return `${formatDateTime(promotion.starts_at)} - ${formatDateTime(promotion.ends_at)}`
}

function PromotionState({ promotion, enabled }: { promotion: Promotion; enabled: boolean }) {
  if (promotion.skip) return <StatusBadge color="grey">Left out</StatusBadge>
  if (!enabled) return <StatusBadge color="orange">Would count</StatusBadge>
  if (promotion.recorded) return <StatusBadge color="green">Recorded</StatusBadge>
  return (
    <Tooltip content="Its campaign ended, it matches no product, or it waits for the next sync.">
      <StatusBadge color="grey">No rows</StatusBadge>
    </Tooltip>
  )
}

function Summary({ data }: { data: PromotionsResponse }) {
  const counted = data.promotions.filter((promotion) => promotion.skip === null).length
  const recorded = data.promotions.filter((promotion) => promotion.recorded).length
  if (!data.enabled) {
    return counted > 0 ? (
      <Text size="small" className="px-6 py-4 text-ui-fg-error">
        {counted} active {counted === 1 ? "promotion lowers" : "promotions lower"} prices for
        every customer, but the price history leaves promotions out (promotions: false). The
        reference prices then miss these reductions. Turn the option on to record them.
      </Text>
    ) : (
      <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
        Promotions are not recorded (promotions: false), and no active promotion would count.
      </Text>
    )
  }
  return (
    <Text size="small" className="px-6 py-4">
      {recorded} of {data.promotions.length} active{" "}
      {data.promotions.length === 1 ? "promotion is" : "promotions are"} recorded in the price
      history.
    </Text>
  )
}

/** Active promotions and whether the price history counts them. */
export function PromotionsSection() {
  const { data, error, errorStatus, loading } =
    useAdminGet<PromotionsResponse>("/admin/omnibus/promotions")
  if (errorStatus === 404) return null

  return (
    <Container className="divide-y p-0">
      <div className="flex flex-col gap-y-1 px-6 py-4">
        <Heading level="h2">Promotions</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          Automatic promotions and public codes lower the price customers pay, so they count
          for the lowest price of the window. Promotions that depend on the cart or the customer
          are left out.
        </Text>
      </div>
      {loading && !data ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-subtle">
          Loading...
        </Text>
      ) : error ? (
        <Text size="small" className="px-6 py-4 text-ui-fg-error">
          Could not load the promotions: {error}
        </Text>
      ) : data ? (
        <>
          <Summary data={data} />
          {data.promotions.length > 0 && (
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Promotion</Table.HeaderCell>
                  <Table.HeaderCell>Runs</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Reason</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.promotions.map((promotion) => (
                  <Table.Row key={promotion.id}>
                    <Table.Cell>
                      <div className="flex flex-col">
                        <Text size="small">{promotion.code ?? promotion.id}</Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {promotion.is_automatic ? "Automatic" : "Code"}
                        </Text>
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small">{runsOf(promotion)}</Text>
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap">
                      <PromotionState promotion={promotion} enabled={data.enabled} />
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small" className="text-ui-fg-subtle">
                        {promotion.skip ? SKIP_LABELS[promotion.skip] : "-"}
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          )}
        </>
      ) : null}
    </Container>
  )
}
