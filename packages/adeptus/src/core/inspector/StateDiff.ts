import { Option, Predicate, Schema } from "effect"
import * as Json from "../journal/Json"
import type { StateDiffEntry } from "./Inspector"
import type { State } from "../router/screen/State"
import { layoutsOf } from "../router/screen/State"
import { pageOf } from "../router/screen/Parts"

const toJson = (value: unknown): Schema.Json | undefined =>
  Option.getOrUndefined(Json.encode(Option.none(), value))

const summarize = (state: State): Record<string, Schema.Json | undefined> => {
  const screen = state.screen
  const summary: Record<string, Schema.Json | undefined> = {
    "screen._tag": screen._tag,
    "screen.href": screen.href,
    "pending": state.pending !== null ? state.pending.href : null,
  }
  if (screen._tag === "Ready") {
    summary["screen.routeId"] = screen.routeId
    summary["screen.data"] = toJson(screen.data)
    summary["screen.params"] = toJson(screen.params)
    summary["screen.search"] = toJson(screen.search)
  } else if (screen._tag === "Failed") {
    summary["screen.routeId"] = screen.routeId
    summary["screen.error"] = toJson(screen.error)
  }
  for (const layout of layoutsOf(screen)) {
    summary[`layout.${layout.routeId}.data`] = toJson(layout.data)
  }
  const page = pageOf(screen)
  if (Option.isSome(page)) {
    summary[`page.${page.value.routeId}.key`] = page.value.key
  }
  return summary
}

const sameJson = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Predicate.isNullish(a) || Predicate.isNullish(b)) return false
  if (typeof a !== typeof b) return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/** Computes a flat, readable diff between two captured router states. */
export const diffStates = (before: State, after: State): ReadonlyArray<StateDiffEntry> => {
  const left = summarize(before)
  const right = summarize(after)
  const paths = new Set([...Object.keys(left), ...Object.keys(right)])
  const diffs: Array<StateDiffEntry> = []
  for (const path of paths) {
    const a = left[path]
    const b = right[path]
    if (sameJson(a, b)) continue
    diffs.push({
      path,
      ...(a !== undefined ? { before: a } : {}),
      ...(b !== undefined ? { after: b } : {}),
    })
  }
  return diffs
}
