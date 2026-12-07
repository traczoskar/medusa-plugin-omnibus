import type { MedusaContainer, RemoteQueryFunction } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

/** Medusa's Query, for reads across modules in workflow steps and routes. */
export type Query = Omit<RemoteQueryFunction, symbol>

export function queryOf(container: MedusaContainer): Query {
  return container.resolve(ContainerRegistrationKeys.QUERY)
}

/** Ids per `IN (...)` filter of a query. */
const CHUNK = 500

/** Unique, non-empty ids in groups small enough for one query filter. */
export function chunks(items: readonly string[]): string[][] {
  const unique = [...new Set(items.filter(Boolean))]
  const result: string[][] = []
  for (let index = 0; index < unique.length; index += CHUNK) {
    result.push(unique.slice(index, index + CHUNK))
  }
  return result
}
