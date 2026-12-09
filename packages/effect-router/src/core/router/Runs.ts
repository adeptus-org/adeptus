import { Array as Arr, Boolean as Bool, Effect, MutableRef, Option, Order, Record as Rec } from "effect"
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
/** The page's summary of an intent: its latest run that may be told, or none. None:
 * no change. */
const intentPatch = (actions: State["actions"], actionKey: string, run: Option.Option<ActionRunData>): Option.Option<State["actions"]> =>
  Option.match(run, {
    onSome: (run) => Option.some({ ...actions, [actionKey]: run }),
    onNone: () => Option.map(Option.liftPredicate(actions, Rec.has(actionKey)), ({ [actionKey]: _, ...rest }) => rest),
  })

/** A run as the page's summary of its intent tells it: without what sent it. */
const withoutSource = (run: ActionRunData): ActionRunData => ({ ...run, source: null })

/** A source's run in `runs`: its latest that may be told, or none. None: no change. */
const sourcePatch = (runs: State["runs"], source: unknown, run: Option.Option<ActionRunData>): Option.Option<State["runs"]> => {
  const shown = Arr.findFirst(runs, (other) => other.source === source)
  return Option.match(run, {
    onNone: () => Option.map(shown, () => runs.filter((other) => other.source !== source)),
    onSome: (run) =>
      Option.match(shown, {
        onNone: () => Option.some([...runs, run]),
        onSome: (before) =>
          Option.map(Option.liftPredicate(run, (run) => run !== before), (run) =>
            runs.map((other) => Bool.match(other === before, { onTrue: () => run, onFalse: () => other }))),
      }),
  })
}

/** The runs each intent on each page, and each source, may still tell, and what the
 * state shows of them: the page's summary and the button's run change together, in
 * one publication. */
export const make = (deps: {
  readonly now: () => State
  readonly publishWith: (change: (state: State) => Option.Option<Partial<State>>) => Effect.Effect<void>
}) => {
  const { now, publishWith } = deps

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
  const told = (run: ActionRunData) => (others: Told): Told =>
    [...others.filter((other) => other.id !== run.id && (isPending(run) || other.id > run.id)), run]
  const untold = (id: RunId) => (others: Told): Told => others.filter((run) => run.id !== id)

  /** Shows what a change to a run's groups leaves: the intent's summary, and the
   * source's run if it has one, in one publication. The intent's runs are kept
   * without their source from the start: what sent them (an element, say) is held
   * by the source's run alone, which goes with its screen. */
  const show = (actionKey: string, source: Option.Option<unknown>, change: (run: (run: ActionRunData) => ActionRunData) => (others: Told) => Told) =>
    Effect.suspend(() => {
      const ofIntent = retell(byIntent, actionKey, change(withoutSource))
      const ofSource = Option.map(source, (source) => ({ source, run: retell(bySource, source, change((run) => run)) }))
      return publishWith(({ actions, runs }) => {
        const nextActions = intentPatch(actions, actionKey, ofIntent)
        const nextRuns = Option.flatMap(ofSource, ({ source, run }) => sourcePatch(runs, source, run))
        return Bool.match(Option.isNone(nextActions) && Option.isNone(nextRuns), {
          onTrue: () => Option.none(),
          onFalse: () =>
            Option.some({ actions: Option.getOrElse(nextActions, () => actions), runs: Option.getOrElse(nextRuns, () => runs) }),
        })
      })
    }).pipe(Effect.withSpan("Router.showRun"))

  // The session the runs told now belong to: each change of session makes another.
  const sessions = MutableRef.make(0)
  /** Told only while the session it was asked in lasts: checked in the step that tells
   * it, so a run of the session before never speaks in the next one. */
  const inSession = (session: number, change: Effect.Effect<void>) =>
    Effect.suspend(() => Bool.match(MutableRef.get(sessions) === session, { onTrue: () => change, onFalse: () => Effect.void }))

  /** How the runs sent now are told, for as long as the session they were sent in lasts:
   * a run that settles after another session started is told to nobody. */
  const ofSession = () => {
    const session = MutableRef.get(sessions)
    return {
      /** A run as it is now: told for its intent and, if it has one, its source. */
      tell: (actionKey: string, source: Option.Option<unknown>, run: ActionRunData) =>
        inSession(session, show(actionKey, source, (as) => told(as(run)))),
      /** A run let go of (interrupted): the run before it, if any, speaks again. */
      untell: (actionKey: string, source: Option.Option<unknown>, id: RunId) =>
        inSession(session, show(actionKey, source, () => untold(id))),
    }
  }

  /** What the buttons of the screen left said goes with it; what still runs stays. */
  const keepPendingRuns = () => {
    for (const source of Array.from(bySource.keys())) retell(bySource, source, (others) => others.filter(isPending))
    return now().runs.filter(isPending)
  }

  /** Another session: no run of the one before is told again. */
  const clear = () => {
    MutableRef.incrementAndGet(sessions)
    byIntent.clear()
    bySource.clear()
  }

  return { ofSession, keepPendingRuns, clear }
}

export type Runs = ReturnType<typeof make>
