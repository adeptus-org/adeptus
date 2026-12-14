import { describe, expect, it } from "vitest"
import { BoundedLog } from "../src/BoundedLog"

describe("BoundedLog", () => {
  it("keeps the latest items past its capacity, oldest first", () => {
    const log = BoundedLog.empty<number>(3).append([1, 2]).append([3, 4]).append([5])
    expect(log.items).toEqual([3, 4, 5])
    expect(log.size).toBe(3)
    expect(log.at(0)).toBe(3)
    expect(log.at(-1)).toBe(5)
    expect(log.at(3)).toBeUndefined()
    expect(log.latest(2)).toEqual([4, 5])
    expect([...log.newestFirst()]).toEqual([5, 4, 3])
    expect(BoundedLog.from(2, [1, 2, 3, 4]).items).toEqual([3, 4])
    expect(BoundedLog.empty<number>(0).append([1]).size).toBe(0)
  })

  it("never changes a log once made, whatever is appended after it", () => {
    let log = BoundedLog.empty<number>(4)
    const seen: Array<readonly [BoundedLog<number>, ReadonlyArray<number>]> = []
    // Enough batches to compact the shared buffer several times.
    for (let i = 0; i < 40; i += 3) {
      log = log.append([i, i + 1, i + 2])
      seen.push([log, [...log]])
    }
    for (const [kept, items] of seen) expect(kept.items).toEqual(items)
    // A second branch from an older log copies its window rather than writing over the newer one.
    const [older, olderItems] = seen[3]
    const branch = older.append([-1])
    expect(branch.items).toEqual([...olderItems.slice(-3), -1])
    expect(seen[4][0].items).toEqual(seen[4][1])
  })

  it("reads the same items twice from one copy and an unchanged log on an empty batch", () => {
    const log = BoundedLog.from(5, [1, 2, 3])
    expect(log.items).toBe(log.items)
    expect(log.append([])).toBe(log)
  })
})
