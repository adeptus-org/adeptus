import { Boolean as Bool, Effect, Equivalence, MutableHashMap, MutableRef, Option, Record as Rec, SubscriptionRef } from "effect"
import type { ActionStatus, AnyRoute, IntentOf } from "../../core/route/Route"
import type { MountedTree } from "../../core/route/Mount"
import { actionKeyOf } from "../../core/router/reads/Addresses"
import type { ActionRunData, RouterState } from "../../core/router/screen/State"
import type { ActionRef } from "../../renderer/view/NavigationServices"
import { actionStatus } from "./ViewStatus"

type State = typeof RouterState.Type
type Selection = { readonly intent: string; readonly routeId: string }
const sameRun = Option.makeEquivalence(Equivalence.strictEqual<ActionRunData>())

/** The same intent can belong to different routes on the same path. */
const selected = (state: State, base: URL, { intent, routeId }: Selection) =>
  Rec.get(state.actions, actionKeyOf(new URL(state.screen.href, base), intent)).pipe(
    Option.filter(run => run.routeId === routeId),
  )

const watch = (selection: Selection) => {
  const last = MutableRef.make(Option.none<ActionRunData>())
  const ref = Effect.runSync(SubscriptionRef.make(actionStatus(Option.none())))
  return (state: State, base: URL) => {
    const next = selected(state, base, selection)
    const previous = MutableRef.getAndSet(last, next)
    // Runs are immutable. Unrelated publications keep the same run object.
    return Bool.match(sameRun(previous, next), {
      onTrue: () => Effect.succeed(ref),
      onFalse: () => Effect.as(SubscriptionRef.set(ref, actionStatus(next)), ref),
    })
  }
}

/** Each outlet owns a stable ref per selection. An unmounted descriptor cannot
 * read results from another tree, even when the route IDs coincide. */
export const actionRefs = (tree: MountedTree, snapshot: () => State, base: () => URL) => {
  const entries = MutableHashMap.empty<Selection, ReturnType<typeof watch>>()
  const watcher = (key: Selection) =>
    Option.getOrElse(MutableHashMap.get(entries, key), () => {
      const entry = watch(key)
      MutableHashMap.set(entries, key, entry)
      return entry
    })

  function observe<R extends AnyRoute, K extends IntentOf<R>>(route: R, intent: K): ActionRef<R, K>
  function observe(route: AnyRoute, intent: string) {
    return Option.match(tree.mountedOf(route), {
      onNone: () => Effect.runSync(SubscriptionRef.make<ActionStatus<unknown>>({ _tag: "Idle" })),
      // New views mount before the outlet publishes to surviving views.
      // Read the new path even when a previous view has already used this ref.
      onSome: ({ id }) => Effect.runSync(watcher({ intent, routeId: id })(snapshot(), base())),
    })
  }
  const sync = (state: State) => {
    const url = base()
    Effect.runSync(Effect.forEach(MutableHashMap.values(entries), update => update(state, url), { discard: true }))
  }
  return { observe, sync }
}
