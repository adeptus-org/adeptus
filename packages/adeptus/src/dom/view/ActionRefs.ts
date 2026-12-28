import {
  Array as Arr,
  Boolean as Bool,
  Effect,
  Equivalence,
  MutableHashMap,
  MutableRef,
  Option,
  Order,
  Record as Rec,
  type Schema,
  SubscriptionRef,
} from "effect"
import { contractOf, type ActionStatus, type AnyRoute, type FormContract, type IntentOf } from "../../core/route/Route"
import { drawnBy, rootsOf, type MountedTree } from "../../core/route/Mount"
import type { MountedRoute as MountedNode } from "../../core/route/Shapes"
import { actionKeyOf } from "../../core/router/reads/Addresses"
import type { ActionRunData, RouterState } from "../../core/router/screen/State"
import { actionRefOf, type ActionRef, type DeclaredForm } from "../../renderer/view/NavigationServices"
import { actionStatus } from "./ViewStatus"

type State = typeof RouterState.Type
type Selection = { readonly intent: string; readonly routeId: string }
/** Which run of the state a ref shows, if any. */
type Select = (state: State, base: URL) => Option.Option<ActionRunData>
const sameRun = /*#__PURE__*/ Option.makeEquivalence(/*#__PURE__*/ Equivalence.strictEqual<ActionRunData>())
const byRun = /*#__PURE__*/ Order.mapInput(Order.Number, (run: ActionRunData) => run.id)

/** The same intent can belong to different routes on the same path. */
const selected =
  ({ intent, routeId }: Selection): Select =>
  (state, base) =>
    Rec.get(state.actions, actionKeyOf(new URL(state.screen.href, base), intent)).pipe(
      Option.filter((run) => run.routeId === routeId),
    )

/** The routes of a tree by id, for the runs that name theirs by it. */
const nodesById = (nodes: ReadonlyArray<MountedNode>): ReadonlyMap<string, MountedNode> => {
  const all = (level: ReadonlyArray<MountedNode>): ReadonlyArray<MountedNode> =>
    level.flatMap((node) => [node, ...all(node.children)])
  return new Map(all(nodes).map((node) => [node.id, node]))
}

/** The latest run on the shown path of an action declared with this contract, whatever
 * its route and intent. */
const declaredWith =
  (nodes: ReadonlyMap<string, MountedNode>, contract: FormContract): Select =>
  (state, base) => {
    const url = new URL(state.screen.href, base)
    const runs = Rec.toEntries(state.actions).filter(
      ([key, run]) =>
        key === actionKeyOf(url, run.intent) &&
        nodes.get(run.routeId)?.actionsOf[run.intent]?.[contractOf] === contract,
    )
    return Arr.match(runs, {
      onEmpty: Option.none,
      onNonEmpty: (found) =>
        Option.some(
          Arr.max(
            Arr.map(found, ([, run]) => run),
            byRun,
          ),
        ),
    })
  }

/** What the keeper of the refs is told: each ref it makes, and each it sets. */
export interface Keeping {
  readonly made: (ref: object) => void
  readonly set: (ref: object) => void
}

const watch = (select: Select, keeping: Keeping) => {
  const last = MutableRef.make(Option.none<ActionRunData>())
  const ref = Effect.runSync(SubscriptionRef.make(actionStatus(Option.none())))
  keeping.made(ref)
  return (state: State, base: URL) => {
    const next = select(state, base)
    const previous = MutableRef.getAndSet(last, next)
    // Runs are immutable. Unrelated publications keep the same run object.
    return Bool.match(sameRun(previous, next), {
      onTrue: () => Effect.succeed(ref),
      onFalse: () =>
        Effect.as(
          Effect.andThen(
            SubscriptionRef.set(ref, actionStatus(next)),
            Effect.sync(() => keeping.set(ref)),
          ),
          ref,
        ),
    })
  }
}

/** Each outlet owns a stable ref per selection. An unmounted descriptor cannot
 * read results from another tree, even when the route IDs coincide. */
export const actionRefs = (tree: MountedTree, snapshot: () => State, base: () => URL, keeping: Keeping) => {
  const entries = MutableHashMap.empty<Selection, ReturnType<typeof watch>>()
  // A contract is the same object wherever it is declared: kept by its identity.
  const forms = new Map<FormContract, ReturnType<typeof watch>>()
  const watcher = (key: Selection) =>
    Option.getOrElse(MutableHashMap.get(entries, key), () => {
      const entry = watch(selected(key), keeping)
      MutableHashMap.set(entries, key, entry)
      return entry
    })
  const formWatcher = (contract: FormContract) =>
    Option.getOrElse(Option.fromUndefinedOr(forms.get(contract)), () => {
      // The tree's routes are read only once a form is followed. The contract is one of the
      // views on screen, which another load of the app may have drawn.
      const entry = watch(declaredWith(nodesById(rootsOf(drawnBy(tree))), contract), keeping)
      forms.set(contract, entry)
      return entry
    })

  const observe = <R extends AnyRoute, K extends IntentOf<R>>(route: R, intent: K): ActionRef<R, K> =>
    actionRefOf(
      Option.match(tree.mountedOf(route), {
        onNone: () => Effect.runSync(SubscriptionRef.make<ActionStatus<unknown, unknown>>({ _tag: "Idle" })),
        // New views mount before the outlet publishes to surviving views.
        // Read the new path even when a previous view has already used this ref.
        onSome: ({ id }) => Effect.runSync(watcher({ intent, routeId: id })(snapshot(), base())),
      }),
    )
  function observeForm<S extends Schema.Top, E extends Schema.Top>(
    form: DeclaredForm<S, E>,
  ): SubscriptionRef.SubscriptionRef<ActionStatus<S["Type"], E["Type"]>>
  function observeForm(form: DeclaredForm<Schema.Top, Schema.Top>) {
    return Effect.runSync(formWatcher(form[contractOf])(snapshot(), base()))
  }
  const sync = (state: State) => {
    const url = base()
    const updates = [...MutableHashMap.values(entries), ...forms.values()]
    Effect.runSync(Effect.forEach(updates, (update) => update(state, url), { discard: true }))
  }
  return { observe, observeForm, sync }
}
