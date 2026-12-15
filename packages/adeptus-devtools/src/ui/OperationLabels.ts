import { Array as Arr, HashMap, Option } from "effect"
import { identity } from "effect/Function"
import type { TimelineEntry } from "../Timeline"

/** Labels are local to the displayed chain. Full opaque IDs remain available
 * for tooltips and searching, including parents outside the recording. */
export const operationLabels = (entries: ReadonlyArray<TimelineEntry>) => {
  const steps = entries.map((row) => {
    const event = Option.liftPredicate(row.raw, (raw) => "_tag" in raw)
    const parents = Option.getOrElse(
      Option.flatMap(event, (e) => Option.fromUndefinedOr(e.parentIds)),
      () => [],
    )
    const child = Option.toArray(Option.flatMap(event, (e) => Option.fromUndefinedOr(e.operationId)))
    return { row, parents, child }
  })
  const ids = Arr.dedupe(steps.flatMap(({ parents, child }) => [...parents, ...child]))
  const labels = HashMap.fromIterable(ids.map((id, index) => [id, `op ${index + 1}`] as const))
  const label = (id: string) => Option.getOrElse(HashMap.get(labels, id), () => id)
  return steps.map(({ row, parents, child }) => {
    const describe = (name: (id: string) => string) =>
      [parents.map(name).join(", "), ...child.map(name)].filter(Boolean).join(" → ")
    return { row, full: describe(identity), short: describe(label) }
  })
}
