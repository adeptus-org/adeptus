import { Schema } from "effect"

/** One line of a replay outline comparison between a recorded session and a new run. */
export const OutlineDiffLine = Schema.Struct({
  kind: Schema.Literals(["same", "added", "removed"]),
  line: Schema.String,
})
export type OutlineDiffLine = typeof OutlineDiffLine.Type

/**
 * Computes a minimal line-level diff between two `Replay.outline` arrays using LCS.
 * Pure and deterministic: suitable for Vitest assertions, CLI reports, and devtools UI.
 */
export const diffOutlines = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): ReadonlyArray<OutlineDiffLine> => {
  const m = before.length
  const n = after.length
  const dp: Array<Array<number>> = Array.from({ length: m + 1 }, () => Array.from({ length: n + 1 }, () => 0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (before[i] === after[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
      }
    }
  }
  const result: Array<OutlineDiffLine> = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (before[i] === after[j]) {
      result.push({ kind: "same", line: before[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      result.push({ kind: "removed", line: before[i]! })
      i++
    } else {
      result.push({ kind: "added", line: after[j]! })
      j++
    }
  }
  while (i < m) {
    result.push({ kind: "removed", line: before[i]! })
    i++
  }
  while (j < n) {
    result.push({ kind: "added", line: after[j]! })
    j++
  }
  return result
}

export const hasOutlineChanges = (diff: ReadonlyArray<OutlineDiffLine>): boolean =>
  diff.some((entry) => entry.kind !== "same")

export const formatOutlineDiff = (diff: ReadonlyArray<OutlineDiffLine>): string =>
  diff.map((entry) => `${entry.kind === "added" ? "+" : entry.kind === "removed" ? "-" : " "} ${entry.line}`).join("\n")
