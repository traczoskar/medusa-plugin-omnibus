import { createLimiter } from "../src/utils/limiter"

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

describe("createLimiter", () => {
  it("runs at most max jobs at a time, the rest in order", async () => {
    const limit = createLimiter(2)
    const gates = [deferred(), deferred(), deferred(), deferred()]
    const started: number[] = []
    const runs = gates.map((gate, index) =>
      limit(async () => {
        started.push(index)
        await gate.promise
        return index
      })
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(started).toEqual([0, 1])
    gates[1]!.resolve()
    await runs[1]
    await new Promise((resolve) => setImmediate(resolve))
    expect(started).toEqual([0, 1, 2])
    gates[0]!.resolve()
    gates[2]!.resolve()
    gates[3]!.resolve()
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3])
    expect(started).toEqual([0, 1, 2, 3])
  })

  it("frees the place of a job that fails", async () => {
    const limit = createLimiter(1)
    await expect(limit(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
    await expect(limit(async () => "next")).resolves.toBe("next")
  })
})
