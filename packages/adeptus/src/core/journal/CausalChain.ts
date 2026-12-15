import { Option } from "effect"
import type { RouterEvent } from "./Event"

/** The operations explicitly connected to one event in a recording, in journal
 * order. A journal can start halfway through a run, or contain many seq:0
 * samples, and server and client can have identical local counters. Never use
 * timestamps, keys, or a nearby event as evidence that two operations belong
 * together. Keep references intact for selection in a view.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const causalChain = (events: ReadonlyArray<RouterEvent>, target: RouterEvent): ReadonlyArray<RouterEvent> =>
  Option.match(Option.fromUndefinedOr(target.operationId), {
    onNone: () => events.filter((event) => event === target),
    onSome: (id) => {
      const local = events.filter((event) => (event.origin ?? "client") === (target.origin ?? "client"))
      const edges = new Map<string, Array<string>>()
      const connect = (a: string, b: string) => {
        const neighbors = edges.get(a) ?? []
        neighbors.push(b)
        edges.set(a, neighbors)
      }
      for (const { operationId, parentIds } of local) {
        if (operationId !== undefined) {
          for (const parent of parentIds ?? []) {
            connect(parent, operationId)
            connect(operationId, parent)
          }
        }
      }
      // Set iteration visits newly added entries once, including on cyclic input.
      const seen = new Set([id])
      for (const node of seen) {
        for (const neighbor of edges.get(node) ?? []) seen.add(neighbor)
      }
      return local.filter((event) => event.operationId !== undefined && seen.has(event.operationId))
    },
  })
