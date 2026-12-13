import { Array as Arr, Number as Num, Option, Predicate } from "effect"
import { constUndefined, constVoid } from "effect/Function"
import type { Journal } from "@adeptus/core"

type PhaseEvent = typeof Journal.RenderPhaseRecorded.Type
type Phase = PhaseEvent["phase"]
type Counter = "patches" | "mutations" | "listenerChanges" | "refChanges"

// Missing counters in legacy events or custom renderers are unknown.
const sumCounter = (draws: ReadonlyArray<PhaseEvent>, field: Counter) => {
  const values = draws.map((draw) => draw[field]).filter(Predicate.isNotUndefined)
  return Option.match(Option.liftPredicate(values, (counts) => counts.length > 0 && counts.length === draws.length), {
    onSome: Num.sumAll,
    onNone: constUndefined,
  })
}

/** A transition includes the outlet draw. Assign each measured interval to
 * the most specific active phase, leaving only the exclusive transition time. */
const phases: ReadonlyArray<Phase> = ["decode", "template", "dom-patch", "view-transition"]

const phaseTimes = (samples: ReadonlyArray<PhaseEvent>, start: number) => {
  const edges: Array<{ at: number; phase: Phase; delta: number }> = []
  for (const { phase, millis, at } of samples.filter((event) => event.millis > 0)) {
    edges.push({ at: at - start - millis, phase, delta: 1 }, { at: at - start, phase, delta: -1 })
  }

  const totals = new Map<Phase, number>()
  const active = new Map<Phase, number>()
  let previous = 0
  let totalMs = 0
  for (const edge of edges.sort((a, b) => a.at - b.at)) {
    const elapsed = edge.at - previous
    const owner = Arr.findFirst(phases, (phase) => elapsed > 0 && (active.get(phase) ?? 0) > 0)
    Option.match(owner, {
      onSome: (phase) => {
        totals.set(phase, (totals.get(phase) ?? 0) + elapsed)
        totalMs += elapsed
      },
      onNone: constVoid,
    })
    active.set(edge.phase, (active.get(edge.phase) ?? 0) + edge.delta)
    previous = edge.at
  }
  return { totals, totalMs }
}

export const renderStats = (events: ReadonlyArray<Journal.RouterEvent>) => {
  const samples = events.filter((event) => event._tag === "RenderPhaseRecorded")
  const draws = samples.filter((event) => event.phase === "dom-patch")
  return {
    ...phaseTimes(samples, events[0]?.at ?? 0),
    draws: draws.length,
    patches: sumCounter(draws, "patches"),
    mutations: sumCounter(draws, "mutations"),
    listenerChanges: sumCounter(draws, "listenerChanges"),
    refChanges: sumCounter(draws, "refChanges"),
  }
}

/** Count only measured updates with zero observed mutations in a single
 * navigation and screen. Useful updates in between contribute no cost here. */
export const repeatedUpdates = (events: ReadonlyArray<Journal.RouterEvent>) => {
  const updates = events.filter((event): event is PhaseEvent =>
    event._tag === "RenderPhaseRecorded" && event.phase === "dom-patch" && event.plan === "update" &&
    event.origin !== "server" && event.navigation !== undefined && event.screenId !== undefined &&
    event.millis > 0 && (event.patches ?? 0) > 0 && event.mutations === 0)
  const groups = Arr.groupBy(updates, (event) => `${event.navigation}:${event.screenId}:${event.label}`)
  return Object.values(groups).filter((passes) => passes.length >= 2)
}
