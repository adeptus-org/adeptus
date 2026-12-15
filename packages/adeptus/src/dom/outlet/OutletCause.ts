import { Boolean as Bool, Match, Option } from "effect"
import { constVoid } from "effect/Function"
import { layoutsOf, type Part, type State } from "../../core/router/screen/State"
import { sameEntries } from "./OutletPlan"

/** Describe the same changes that tell a retained page or layout to update.
 * Only resource names and state tags leave the adapter, never the payload. */
const contentChanges = (changes: Array<string>, before: Part, after: Part, prefix = "") => {
  if (before.data !== after.data) changes.push(`${prefix}data`)
  if (!sameEntries(before.search, after.search)) changes.push(`${prefix}search`)
  if (before.resources !== after.resources) {
    const names = new Set([...Object.keys(before.resources), ...Object.keys(after.resources)])
    for (const name of names) {
      const previous = before.resources[name]
      const next = after.resources[name]
      if (previous !== next) {
        const from = previous?._tag ?? "absent"
        const to = next?._tag ?? "absent"
        const status = Bool.match(from === to, { onTrue: () => `${to} replaced`, onFalse: () => `${from} → ${to}` })
        changes.push(`${prefix}resource ${name}: ${status}`)
      }
    }
  }
}

const screenChanges = (changes: Array<string>, previous: State["screen"], next: State["screen"]) => {
  Match.value({ previous, next }).pipe(
    Match.when(
      () => previous._tag !== next._tag,
      () => changes.push(`screen ${previous._tag} → ${next._tag}`),
    ),
    Match.when(
      () => previous.screenId !== next.screenId,
      () => changes.push(`screen ${next._tag}`),
    ),
    Match.when({ previous: { _tag: "Ready" }, next: { _tag: "Ready" } }, ({ previous, next }) => {
      contentChanges(changes, previous, next)
      if (!sameEntries(previous.params, next.params)) changes.push("params")
      if (previous.href !== next.href && !changes.includes("search")) changes.push("address")
    }),
    Match.orElse(constVoid),
  )
  const layouts = layoutsOf(previous)
  for (const [index, layout] of layoutsOf(next).entries()) {
    const prior = layouts[index]
    if (prior && prior !== layout && prior.routeId === layout.routeId && prior.key === layout.key)
      contentChanges(changes, prior, layout, `layout ${layout.routeId} `)
  }
}

const navigationPhase = (state: State) =>
  state.origin?.phase ??
  Match.value(state).pipe(
    Match.when(
      (s) => Boolean(s.pending),
      () => "pending",
    ),
    Match.when(
      (s) => Boolean(s.linkFailure),
      () => "failed",
    ),
    Match.orElse(() => "settled"),
  )

/** A publication may settle a navigation and change several inputs together. */
const causeOf = (before: State, after: State): string => {
  const changes: Array<string> = []
  if (before.screen !== after.screen) screenChanges(changes, before.screen, after.screen)
  Match.value(after).pipe(
    Match.when(
      (s) => before.origin !== s.origin || before.pending !== s.pending || before.linkFailure !== s.linkFailure,
      () => changes.push(`navigation ${navigationPhase(after)}`),
    ),
    Match.when(
      (s) => before.navigation !== s.navigation,
      () => changes.push("navigation committed"),
    ),
    Match.orElse(constVoid),
  )
  if (!sameEntries(before.actions, after.actions) || !sameEntries(before.runs, after.runs)) changes.push("actions")
  if (before.source !== after.source) changes.push("data source")
  return changes.join(" · ") || "state published"
}

/** One previous publication per inspected outlet. */
export const trackOutletCause = () => {
  let previous = Option.none<State>()
  return (state: State) => {
    const cause = Option.match(previous, {
      onNone: () => `initial screen ${state.screen._tag}`,
      onSome: (prev) => causeOf(prev, state),
    })
    previous = Option.some(state)
    return cause
  }
}
