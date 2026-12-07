import { useCallback, useEffect, useState } from "react"

import { sdk } from "./sdk"

export type AdminGet<T> = {
  data: T | null
  error: string | null
  /** HTTP status of the last failed request, if any. */
  errorStatus: number | null
  loading: boolean
  reload: () => void
}

/** GETs a plugin admin route and keeps the latest answer. */
export function useAdminGet<T>(path: string): AdminGet<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoading(true)
    sdk.client
      .fetch<T>(path)
      .then((response) => {
        if (!current) return
        setData(response)
        setError(null)
        setErrorStatus(null)
      })
      .catch((reason: unknown) => {
        if (!current) return
        setError(reason instanceof Error ? reason.message : String(reason))
        const status = (reason as { status?: unknown } | null)?.status
        setErrorStatus(typeof status === "number" ? status : null)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [path, round])

  const reload = useCallback(() => setRound((value) => value + 1), [])
  return { data, error, errorStatus, loading, reload }
}
