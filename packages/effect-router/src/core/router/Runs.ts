import { Array as Arr, Boolean as Bool, Effect, Option, Order, Record as Rec } from "effect"
import type { RunId } from "../Ids"
import type { ActionRunData, State } from "./State"

// The runs of the actions sent from a screen, and which of them each intent and source shows.

export const isPending = (run: ActionRunData) => run.status === "pending"

export const newest = Order.mapInput(Order.Number, (run: ActionRunData) => run.id)

/** The runs of one intent on a page, or of one source, that may still be told. */
export type Told = ReadonlyArray<ActionRunData>

/** The latest of them: the one shown. */
export const latestOf = (told: Told): Option.Option<ActionRunData> =>
  Option.map(Option.liftPredicate(told, Arr.isReadonlyArrayNonEmpty), Arr.max(newest))

/** The runs each intent on each page, and each source, may still tell, and what the
 * state shows of them. */
export const make = (deps: {
  readonly now: () => State
  readonly publishWith: (change: (state: State) => Option.Option<Partial<State>>) => Effect.Effect<void>
}) => {
  const { now, publishWith } = deps
  const setRun = (id: string, run: ActionRunData) => publishWith(({ actions }) => Option.some({ actions: { ...actions, [id]: run } }))

  // The runs that may still be told, of each intent on each page (by its actionKey)
  // and of each source: the latest one not interrupted is the one shown. An older
  // one settling never speaks for a newer one still running; a newer one
  // interrupted gives the word back to the one before it. A run that settles lets
  // go of those before it, which nothing can bring back any more.
  const byIntent = new Map<string, Told>()
  const bySource = new Map<unknown, Told>()
  /** A group's runs after a change to them, and the latest of them: a group left
   * with none is let go. */
  const retell = <K>(groups: Map<K, Told>, group: K, change: (told: Told) => Told): Option.Option<ActionRunData> => {
    const told = change(groups.get(group) ?? [])
    groups.delete(group)
    for (const some of Option.toArray(Option.liftPredicate(told, Arr.isReadonlyArrayNonEmpty))) groups.set(group, some)
    return latestOf(told)
  }
  const tellIn = <K>(groups: Map<K, Told>, group: K, run: ActionRunData) =>
    retell(groups, group, (told) => [...told.filter((other) => other.id !== run.id && (isPending(run) || other.id > run.id)), run])
  const untellIn = <K>(groups: Map<K, Told>, group: K, id: RunId) =>
    retell(groups, group, (told) => told.filter((run) => run.id !== id))

  /** What the buttons of the screen left said goes with it; what still runs stays. */
  const keepPendingRuns = () => {
    for (const source of Array.from(bySource.keys())) retell(bySource, source, (told) => told.filter(isPending))
    return now().runs.filter(isPending)
  }

  /** The summary of an intent on a page: its latest run that may be told, or none. */
  const showIntent = (actionKey: string, run: Option.Option<ActionRunData>) =>
    Option.match(run, {
      onSome: (run) => setRun(actionKey, { ...run, source: null }),
      onNone: () =>
        publishWith(({ actions }) =>
          Option.map(
            Option.liftPredicate(actions, Rec.has(actionKey)),
            ({ [actionKey]: _, ...rest }) => ({ actions: rest }),
          )
        ),
    })
  /** A source's run in `runs`: its latest that may be told, or none. */
  // A run is stored as the schema has it; the state reads it typed by the routes.
  const showSource = (source: unknown, run: Option.Option<ActionRunData>) =>
    publishWith(({ runs }) => {
      const shown = Arr.findFirst(runs, (other) => other.source === source)
      return Option.match(run, {
        onNone: () => Option.map(shown, () => ({ runs: runs.filter((other) => other.source !== source) })),
        onSome: (run) =>
          Option.match(shown, {
            onNone: () => Option.some({ runs: [...runs, run] }),
            onSome: (before) =>
              Option.map(Option.liftPredicate(run, (run) => run !== before), (run) => ({
                runs: runs.map((other) => Bool.match(other === before, { onTrue: () => run, onFalse: () => other })),
              })),
          }),
      })
    }).pipe(Effect.withSpan("Router.showSource"))

  return { byIntent, bySource, tellIn, untellIn, keepPendingRuns, showIntent, showSource }
}

export type Runs = ReturnType<typeof make>
