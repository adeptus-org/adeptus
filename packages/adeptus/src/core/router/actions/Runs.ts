import { Array as Arr, Context, Effect, Layer, MutableRef, Option, Order, Record as Rec, Result } from "effect"
import type { NavigationId, RunId } from "../../Ids"
import type { ActionRunData, State } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Lifetimes } from "../session/Generations"
import type { Generation } from "../session/Generations"

// The runs of the actions sent from a screen, and which of them each intent and source shows.

export const isPending = (run: ActionRunData) => run.status === "pending"

export const newest = /*#__PURE__*/ Order.mapInput(Order.Number, (run: ActionRunData) => run.id)

/** The runs of one intent on a page, or of one source, that may still be told. */
export type Told = ReadonlyArray<ActionRunData>

/** The latest of them: the one shown. */
export const latestOf = (told: Told): Option.Option<ActionRunData> =>
  Option.map(Option.liftPredicate(told, Arr.isReadonlyArrayNonEmpty), Arr.max(newest))

/** What the buttons of the screen left said goes with it; what still runs stays: the
 * runs a newly committed screen shows. */
export const pendingRuns = (state: State): State["runs"] => state.runs.filter(isPending)

/** The page's summary of an intent: its latest run that may be told, or none. None:
 * no change. */
const intentPatch = (
  actions: State["actions"],
  actionKey: string,
  run: Option.Option<ActionRunData>,
): Option.Option<State["actions"]> =>
  Option.match(run, {
    onSome: (run) => Option.some({ ...actions, [actionKey]: run }),
    onNone: () =>
      Option.map(Option.liftPredicate(actions, Rec.has(actionKey)), (actions) => Rec.remove(actions, actionKey)),
  })

/** A run as the page's summary of its intent tells it: without what sent it. */
const withoutSource = (run: ActionRunData): ActionRunData => ({ ...run, source: null })

/** A source's run in `runs`: its latest that may be told, or none. None: no change. */
const sourcePatch = (
  runs: State["runs"],
  source: unknown,
  run: Option.Option<ActionRunData>,
): Option.Option<State["runs"]> => {
  const shown = Arr.findFirst(runs, (other) => other.source === source)
  return Option.match(run, {
    onNone: () => Option.map(shown, () => runs.filter((other) => other.source !== source)),
    onSome: (run) =>
      Option.match(shown, {
        onNone: () => Option.some([...runs, run]),
        onSome: (before) =>
          Option.map(
            Option.liftPredicate(run, (run) => run !== before),
            (run) => runs.map((other) => (other === before ? run : other)),
          ),
      }),
  })
}

/**
 * The runs each intent on each page (by its actionKey), and each source, may still
 * tell, as one value: the latest one not interrupted is the one shown. An older one
 * settling never speaks for a newer one still running; a newer one interrupted gives
 * the word back to the one before it. A run that settles lets go of those before it,
 * which nothing can bring back any more.
 *
 * It is of one session (`generation`): another session's runs are never told again.
 * And its sources' runs are of the screen one navigation committed (`navigation`, as
 * the state names it): a newer screen keeps only what still runs of them, as it shows.
 */
interface Ledger {
  readonly generation: Generation
  readonly navigation: NavigationId | undefined
  readonly byIntent: ReadonlyMap<string, Told>
  readonly bySource: ReadonlyMap<unknown, Told>
}

/** A group's runs after a change to them: a group left with none is let go. */
const retold = <K>(
  groups: ReadonlyMap<K, Told>,
  group: K,
  change: (told: Told) => Told,
): readonly [ReadonlyMap<K, Told>, Told] => {
  const told = change(groups.get(group) ?? [])
  const next = new Map(groups)
  if (Arr.isReadonlyArrayNonEmpty(told)) next.set(group, told)
  else next.delete(group)
  return [next, told]
}

/** The ledger as it holds for this state, of this session: a session after the one it
 * was of starts empty, and a screen committed after the one its sources' runs were
 * told on keeps only what still runs of them. */
const ledgerFor = (ledger: Ledger, generation: Generation, state: State): Ledger => {
  if (ledger.generation !== generation)
    return { generation, navigation: state.navigation, byIntent: new Map(), bySource: new Map() }
  if (ledger.navigation === state.navigation) return ledger
  const bySource = new Map<unknown, Told>()
  for (const [source, told] of ledger.bySource) {
    const running = told.filter(isPending)
    if (Arr.isReadonlyArrayNonEmpty(running)) bySource.set(source, running)
  }
  return { ...ledger, navigation: state.navigation, bySource }
}

const told =
  (run: ActionRunData) =>
  (others: Told): Told => [
    ...others.filter((other) => other.id !== run.id && (isPending(run) || other.id > run.id)),
    run,
  ]
const untold =
  (id: RunId) =>
  (others: Told): Told =>
    others.filter((run) => run.id !== id)

/** The runs each intent on each page, and each source, may still tell, and what the
 * state shows of them: the page's summary and the button's run change together, in
 * one publication. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now, publishWith, subscribeDrawer } = yield* ScreenState
  const { generation } = yield* Lifetimes
  // Changed only inside the state's own change, in the same synchronous step as the
  // state it goes with, and brought up to each state as it is drawn: the one place it
  // is kept.
  const ledger = MutableRef.make<Ledger>({
    generation: generation(),
    navigation: now().navigation,
    byIntent: new Map(),
    bySource: new Map(),
  })
  // A screen committed, or a session followed, lets go at once of what the sources of
  // the one before said: nothing of theirs is held past their screen.
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      subscribeDrawer((state) => {
        MutableRef.set(ledger, ledgerFor(MutableRef.get(ledger), generation(), state))
        return Result.succeed(undefined)
      }, false),
    ),
    (stop) => Effect.sync(stop),
  )

  /** Publishes a run's intent and source together while its generation is current. */
  const ofSession = (isCurrent: () => boolean) => {
    const show = (
      actionKey: string,
      source: Option.Option<unknown>,
      changeIntent: (others: Told) => Told,
      changeSource = changeIntent,
    ) =>
      publishWith((state) => {
        // The generation, the ledger, and the state are checked and changed in the
        // same synchronous step, even when this publication had to wait.
        if (!isCurrent()) return Option.none()
        const before = ledgerFor(MutableRef.get(ledger), generation(), state)
        const [byIntent, ofIntent] = retold(before.byIntent, actionKey, changeIntent)
        const ofSource = Option.map(source, (source) => ({
          source,
          retold: retold(before.bySource, source, changeSource),
        }))
        MutableRef.set(ledger, {
          ...before,
          byIntent,
          bySource: Option.match(ofSource, {
            onNone: () => before.bySource,
            onSome: ({ retold: [bySource] }) => bySource,
          }),
        })
        const nextActions = intentPatch(state.actions, actionKey, latestOf(ofIntent))
        const nextRuns = Option.flatMap(ofSource, ({ source, retold: [, runs] }) =>
          sourcePatch(state.runs, source, latestOf(runs)),
        )
        if (Option.isNone(nextActions) && Option.isNone(nextRuns)) return Option.none()
        return Option.some({
          actions: Option.getOrElse(nextActions, () => state.actions),
          runs: Option.getOrElse(nextRuns, () => state.runs),
        })
      }).pipe(Effect.withSpan("Router.showRun"))

    return {
      /** A run as it is now: told for its intent and, if it has one, its source. */
      tell: (actionKey: string, source: Option.Option<unknown>, run: ActionRunData) =>
        show(actionKey, source, told(withoutSource(run)), told(run)),
      /** A run let go of (interrupted): the run before it, if any, speaks again. */
      untell: (actionKey: string, source: Option.Option<unknown>, id: RunId) => show(actionKey, source, untold(id)),
    }
  }

  return { ofSession }
})

export type Runs = Effect.Success<ReturnType<typeof make>>

/** The action runs the screen shows, by session. */
export class ActionRuns extends /*#__PURE__*/ Context.Service<ActionRuns, Runs>()("adeptus/router/ActionRuns") {}

export const layer = /*#__PURE__*/ Layer.effect(ActionRuns, make())
