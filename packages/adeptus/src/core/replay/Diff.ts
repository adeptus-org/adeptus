import { Schema, TextDiff } from "effect"

/** One line of a replay outline comparison between a recorded session and a new run.
 *
 * @since 0.1.0
 * @category Testing
 */
export const OutlineDiffLine = /*#__PURE__*/ Schema.Struct({
  kind: /*#__PURE__*/ Schema.Literals(["same", "added", "removed"]),
  line: Schema.String,
})
export type OutlineDiffLine = typeof OutlineDiffLine.Type

const kindOf = { Equal: "same", Insert: "added", Delete: "removed" } as const

/**
 * Computes a minimal line-level diff between two `Replay.outline` arrays (Myers, in
 * linear space, by `TextDiff`). Pure and deterministic: suitable for Vitest
 * assertions, CLI reports, and devtools UI.
 *
 * @since 0.1.0
 * @category Testing
 */
export const diffOutlines = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): ReadonlyArray<OutlineDiffLine> =>
  TextDiff.diff(before, after).flatMap((edit) => edit.items.map((line) => ({ kind: kindOf[edit._tag], line })))

/** Whether a diff of two outlines has a line added or removed.
 *
 * @since 0.1.0
 * @category Testing
 */
export const hasOutlineChanges = (diff: ReadonlyArray<OutlineDiffLine>): boolean =>
  diff.some((entry) => entry.kind !== "same")

/** A diff of two outlines as text: a line each, marked `+` when added, `-` when
 * removed, and a space when the same.
 *
 * @since 0.1.0
 * @category Testing
 */
export const formatOutlineDiff = (diff: ReadonlyArray<OutlineDiffLine>): string =>
  diff.map((entry) => `${entry.kind === "added" ? "+" : entry.kind === "removed" ? "-" : " "} ${entry.line}`).join("\n")
