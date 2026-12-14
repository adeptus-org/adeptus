import { Array as Arr, Boolean as Bool, Cause, Context, Deferred, Effect, Exit, FiberSet, Match as Matching, MutableRef, Option, Record as Rec, Ref, Result, Schema, Scope } from "effect"
import { changesFragment, Navigation } from "../../Navigation"
import { fromPorts } from "../../store/Store"
import { ActionDefect, ActionFailed, ActionGuardFailed, ActionProviderFailed, ActionRedirected, InvalidActionInput, RouteNotFound, validationIssues } from "../../errors"
import { RunId } from "../../Ids"
import { contractOf, formFields, matchChain, prepareFormAction, rootsOf, selectRoute } from "../../route/Route"
import { ReceiveRedirect } from "../../route/FormAction"
import type { ActionErrorOf, ActionFailureOf, ActionResultOf, AnyRoute, AsLayout, BuiltAction, IntentOf, RouteTree, Values } from "../../route/Route"
import type { ActionError } from "../../errors"
import { detached } from "../../effect/services"
import { actionKeyOf, address, dataKeyOf } from "../reads/Addresses"
import type * as Branches from "../session/Branches"
import { owned } from "../session/Generations"
import type { Generation } from "../session/Generations"
import { branchOf } from "../reads/Queries"
import type { Settle } from "./Optimism"
import { OptimisticChanges } from "./Optimism"
import { ActionRuns } from "./Runs"
import { JournalWriter } from "../../journal/Writer"
import { RouterJournal } from "../../journal/Journal"
import { ReceiveTiming, type ServerTiming } from "../../journal/ActionTiming"
import { ChaosError, RouterChaos } from "../../inspector/Chaos"
import { Lifetimes } from "../session/Generations"
import { Refresh, Refreshing } from "../resources/Refresh"
import { KeysShown } from "../resources/KeysShown"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { RouterNavigations } from "../navigation/Navigations"
import { ScreenState } from "../screen/Screens"
import { reportBackground } from "../Background"
import type { ActionRunData, Found } from "../screen/State"
import type { Cache } from "../../cache/CachePort"
import { invalidatedName } from "../../query/RouteQuery"
import type { Loads } from "../../loads/Loads"

// The actions a screen sends: each run through its branch's guards, told as it goes.

interface ActionRuntime<Tree extends AnyRoute> {
  readonly hasAction: (url: URL, intent: string) => boolean
  readonly submit: (url: URL, intent: string, form: FormData, source: unknown) => Effect.Effect<unknown, ActionError<ActionErrorOf<Tree>> | RouteNotFound>
  readonly act: <R extends Tree, K extends IntentOf<R>>(url: URL, intent: K, form: FormData, route: R) =>
    Effect.Effect<ActionResultOf<R, K>, ActionError<ActionFailureOf<R, K>> | RouteNotFound>
  readonly runAction_: (effect: Effect.Effect<unknown>) => void
}

/** Runs the actions sent from the screen: each authorized by its guards and run
 * with the services its Layers provide, its optimistic change shown and taken back if it fails. */
export const make = Effect.fnUntraced(function*<Services, Rt extends AnyRoute, Layouts extends AnyRoute>(deps: {
  readonly tree: RouteTree<Rt, unknown, unknown, Layouts>
  /** Actions run with the services of their authorized branch. */
  readonly openAction: Effect.Success<ReturnType<typeof Branches.make<Services>>>["openAction"]
}): Effect.fn.Return<
  ActionRuntime<Rt | AsLayout<Layouts>>,
  never,
  Navigation | Cache | Loads | Scope.Scope | Lifetimes | ActionRuns | OptimisticChanges | Refreshing | KeysShown | ShippedAnswers | JournalWriter | RouterNavigations | ScreenState
> {
  type Tree = Rt | AsLayout<Layouts>
  const backend = yield* Navigation
  const navigations = yield* RouterNavigations
  const { now } = yield* ScreenState
  const store = yield* fromPorts
  const scope = yield* Scope.Scope
  const { generation } = yield* Lifetimes
  const runs = yield* ActionRuns
  const optimism = yield* OptimisticChanges
  const journal = yield* JournalWriter
  const timings = (yield* RouterJournal).actionTimings === true
  const chaos = yield* RouterChaos
  const refreshing = yield* Refreshing
  const { visibleKeys } = yield* KeysShown
  const shipped = yield* ShippedAnswers
  const { openAction } = deps
  /** After a save: what a server's render was still sending of the keys it made old is
   * older, and the screen loads again behind what it shows. */
  const refreshBehind = (expired: ReadonlySet<string>) => Effect.suspend(() =>
    Effect.andThen(shipped.releaseExpired(visibleKeys()), refreshing.refreshBehind(Refresh.AllExcept({ except: expired }))))
  const routes = rootsOf(deps.tree)
  const mutations = yield* Ref.make(0)
  const actionFibers = yield* FiberSet.make<unknown, unknown>()
  const runAction_ = yield* detached(FiberSet.runtime(actionFibers)<never>())

  /** Whether a route of the address's chain has an action of this name: what the
   * browser's form is claimed by, before any params are decoded. */
  const hasAction = (url: URL, intent: string) =>
    Option.exists(selectRoute(routes, url.pathname), (chain) =>
      [chain.page, ...chain.layouts].some(({ route }) => Rec.has(route.actionsOf, intent)))

  /** The route of the chain that has an action of this name, with its params decoded:
   * the only one, since a branch declares an intent once (`InvalidRoutes`). */
  interface Selected<A, E, R> {
    readonly at: Found
    readonly action: BuiltAction<Values, unknown, Values, A, E, R>
    readonly branch: ReadonlyArray<Found>
  }
  // A form may target any action in this tree. A typed request additionally checks
  // the exact route descriptor before allowing the action's result and error out.
  type ByAddress = { readonly _tag: "ByAddress" }
  type ByRoute<R> = { readonly _tag: "ByRoute"; readonly route: R }
  function actionAt(url: URL, intent: string, target: ByAddress): Effect.Effect<Option.Option<Selected<unknown, ActionErrorOf<Tree>, Services | Scope.Scope>>>
  function actionAt<R extends Tree, K extends IntentOf<R>>(url: URL, intent: K, target: ByRoute<R>): Effect.Effect<Option.Option<Selected<ActionResultOf<R, K>, ActionFailureOf<R, K>, Services | Scope.Scope>>>
  function actionAt(url: URL, intent: string, target: ByAddress | ByRoute<Tree>): Effect.Effect<Option.Option<Selected<unknown, unknown, unknown>>> {
    const accepts = Matching.valueTags(target, {
      ByAddress: () => (_at: Found) => true,
      ByRoute: ({ route }) => (at: Found) => at.route.descriptor === route,
    })
    return Effect.map(matchChain(routes, url), (chain) =>
      Option.flatMap(Option.flatMap(chain, branchOf), (branch) =>
        Arr.findLast(branch, (at, index) =>
          Option.filter(Rec.get(at.route.actionsOf, intent), () => accepts(at)).pipe(
            Option.map((action) => ({ at, action, branch: branch.slice(0, index + 1) })),
          ))))
  }

  const performAction = Effect.fn("Router.performAction")(function*<A, E>(
    owner: Generation,
    actionScope: Scope.Scope,
    url: URL,
    intent: string,
    formData: FormData,
    selection: Effect.Effect<Option.Option<Selected<A, E, Services | Scope.Scope>>>,
    /** What sent it, if anything did. */
    source: Option.Option<{}>,
  ) {
    const isCurrent = () => generation() === owner
    const entry = backend.currentEntryId()
    const navigation = navigations.latest()
    const { tell, untell } = runs.ofSession(isCurrent)
    const href = address(url)
    const { action, at, branch } = yield* Option.match(
      yield* selection,
      { onNone: () => Effect.fail(new RouteNotFound({ href })), onSome: (found) => Effect.succeed(found) },
    )
    // By path: a form posts to its page's path, whatever query the page was opened with.
    const actionKey = actionKeyOf(url, intent)
    const id = RunId.make(yield* Ref.updateAndGet(mutations, (n) => n + 1))
    // The form's text fields, but the intent: what the action's own schema decodes.
    const fields = formFields(formData)
    let server: ServerTiming | undefined
    let destination: URL | undefined
    let savedResult: unknown
    const say = (status: ActionRunData["status"], error: Option.Option<ActionError<E>>) => {
      const run: ActionRunData = {
        id, routeId: at.route.id, source: Option.getOrNull(source), intent, href, status, input: fields, error: Option.getOrNull(error),
        ...(status === "done" ? { result: savedResult } : {}),
      }
      // The page's summary of the intent holds no element: only `runs` does, and lets it
      // go with its screen. Both change in one publication.
      return Effect.andThen(
        journal.write({ _tag: "ActionRun", run: id, route: at.route.id, intent, href, status,
          ...(status === "pending" ? { fields } : {}), ...(server ? { server } : {}) }),
        tell(actionKey, source, run),
      )
    }
    const fail = (error: ActionError<E>) => Effect.andThen(say("error", Option.some(error)), Effect.fail(error))
    const key = dataKeyOf(at, url)
    // The optimistic change this run shows on screen, if it shows one: what a failure
    // or an interruption takes back, and a success keeps. Settling a change never
    // shown, or settled already, does nothing.
    const settleChange = (how: Settle) => optimism.settle(id, key, how)

    // Whether `action.run` saved: from then on the run is done, whatever its upkeep
    // (its change kept, what it made old) or the drawing of it does. A failure there
    // is the renderer's or the app's, told as it is, never a failure to save: a retry
    // offered for it would make the change again.
    const confirmed = MutableRef.make(false)
    const toldDone = MutableRef.make(false)
    const done = Effect.suspend(() =>
      Bool.match(MutableRef.getAndSet(toldDone, true), { onTrue: () => Effect.void, onFalse: () => say("done", Option.none()) })
    )
    // An interrupted action is no failure of the app's: this run's change is taken
    // back, and it is no longer pending, as if it had never been sent. It covers the
    // whole life of the run from its pending on, its input's decoding included.
    // Interrupted once saved (as its upkeep ends), it is still done: a saved change is
    // never taken back from what the page shows.
    const forget = Effect.suspend(() =>
      Bool.match(MutableRef.get(confirmed), {
        onTrue: () => done,
        onFalse: () =>
          Effect.when(
            Effect.andThen(
              Effect.andThen(settleChange("takeBack"), journal.write({ _tag: "ActionRun", run: id, route: at.route.id, intent, href, status: "forgotten" })),
              untell(actionKey, source, id),
            ),
            Effect.sync(isCurrent),
          ),
      })
    )

    /** Run the action with its level's services after authorization. */
    const run = (context: Context.Context<Services>) =>
      Effect.gen(function*() {
        yield* Result.match(at.prepared, { onSuccess: () => Effect.void, onFailure: ({ cause }) => fail(new ActionDefect({ intent, cause })) })
        // The action's schema may be asynchronous, and needs no services.
        const prepared = yield* prepareFormAction(action, { url, intent, fields, params: at.params, search: at.search, formData }).pipe(
          Effect.catch((error) => fail(new InvalidActionInput({ intent, issue: error.message, issues: validationIssues(error.issue) }))),
        )
        const optimistic = Option.fromNullishOr(prepared.optimistic)
        for (const change of Option.toArray(optimistic)) {
          yield* optimism.apply(id, key, change)
        }
        // In a scope of its own: what the action acquires is released when it ends.
        // Interrupted while it runs, it is forgotten; once it has ended, what it ended
        // as is told whole.
        const request = action[contractOf]
          ? Effect.provideService(prepared.run, ReceiveRedirect, to => { destination = to })
          : prepared.run
        const submit = timings ? Effect.provideService(request, ReceiveTiming, timing => { server = timing }) : request
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.flatMap(Effect.exit(restore(Effect.scoped(
            Bool.match(chaos.enabled, {
              onFalse: () => submit,
              onTrue: () => chaos.intercept("action", at.route.id, intent)(submit),
            }).pipe(Effect.provide(context)),
          ))), (exit) => Exit.match(exit, {
          onFailure: (cause) =>
            Bool.match(Cause.hasInterruptsOnly(cause), {
              // Interrupted from within (the action's own effect stopped itself): the same.
              onTrue: () => Effect.interrupt,
              onFalse: () =>
                Effect.andThen(
                  settleChange("takeBack"),
                  fail(Option.match(
                    Option.filter(Cause.findErrorOption(cause), (error): error is E => !Schema.is(ChaosError)(error)),
                    {
                      onSome: (error): ActionError<E> => new ActionFailed({ intent, error }),
                      onNone: (): ActionError<E> => new ActionDefect({ intent, cause }),
                    },
                  )),
                ),
            }),
          // Made: the change stays on screen until a load replaces it, so nothing flickers back. What it
          // made old (named keys and tags, and what was built from them) loads again: now
          // what is on screen, behind it, and the rest before it is drawn next. An action
          // that names nothing cannot say what it changed: the whole screen loads again.
          onSuccess: ({ result, invalidates }) =>
            Effect.gen(function*() {
              savedResult = result
              MutableRef.set(confirmed, true)
              yield* settleChange("keep")
              // Saved already: an `invalidates` that throws is logged, and the action is
              // still done. Nothing named is made old, and the whole screen loads again
              // behind it, as for an action that names nothing: it never runs again.
              // What it names is the store's keys and tags by then: a query is its own
              // tag, one with its arguments its entry's key. Arguments that do not encode
              // name no entry, as an `invalidates` that throws names nothing.
              const named = yield* Effect.try(invalidates).pipe(
                Effect.flatMap((said) => Effect.transposeOption(Option.map(said, (all) => Effect.forEach(all, invalidatedName)))),
                Effect.catchCause((cause) =>
                  Effect.as(Effect.logError("An action was saved, but its invalidates threw: what is on screen loads again.", cause), Option.none<ReadonlyArray<string>>())),
              )
              const names = Option.getOrElse(named, (): ReadonlyArray<string> => [])
              // Every key named is made old, on screen too: its version moves, so a load
              // that started before this save is never joined nor kept as fresh, and a
              // refresh that fails leaves it old for the next visit. A change shown
              // optimistically names its own key too: the store never held it, and what
              // it held from before this save is old now.
              const own = Option.toArray(Option.as(optimistic, key))
              const targets = [...own, ...names]
              if (destination) {
                yield* done
                // A slow response cannot take over a newer submit, a navigation
                // still waiting for a guard, or a different history entry.
                const current = isCurrent() && entry === backend.currentEntryId() &&
                  navigation === navigations.latest() && now().actions[actionKey]?.id === id
                if (!current) {
                  if (isCurrent() && targets.length) yield* store.expire(targets)
                  return result
                }
                if (!changesFragment(backend.currentUrl(), destination)) {
                  const leaving = Option.isNone(named) ? visibleKeys() : []
                  const expire = Effect.suspend(() => {
                    const shown = new Set(visibleKeys())
                    const keys = [...targets, ...leaving.filter(key => !shown.has(key))]
                    return isCurrent() && keys.length ? store.expire(keys) : Effect.void
                  })
                  yield* Effect.forkIn(navigations.afterAction(destination).pipe(
                    Effect.ensuring(expire),
                    Effect.catchCause(reportBackground("Could not follow a successful form submission")),
                  ), owner.scope, { startImmediately: true })
                  return result
                }
                // A fragment change never goes through the router's loaders.
                backend.navigate(destination.href, { history: "replace", info: {} })
              }
              const expired = yield* Arr.match(targets, {
                onEmpty: () => Effect.succeed<ReadonlyArray<string>>([]),
                onNonEmpty: (names) => store.expire(names),
              })
              yield* done
              // Following already refreshes the expired keys. A save with no list
              // also refreshes the rest of this router's screen.
              yield* Effect.when(
                Effect.forkIn(refreshBehind(new Set([...own, ...expired])), owner.scope),
                Effect.sync(() => isCurrent() && Option.isNone(named)),
              )
              return result
            }),
        })))
      })

    const sent = Effect.gen(function*() {
      yield* say("pending", Option.none())
      // The guards of its route's branch first, as a navigation to it would run them:
      // an action sent straight to a guarded address is refused, or led elsewhere,
      // before its input is read or its effect runs.
      return yield* Matching.valueTags(yield* openAction(branch, url, actionScope), {
        Open: ({ context }) => run(context),
        Redirect: (redirect) =>
          Effect.andThen(
            Effect.forkIn(
              Effect.sync(() => backend.navigate(new URL(redirect.href, url).href, { history: "push", info: { redirects: 1 } })),
              scope,
            ),
            fail(new ActionRedirected({ intent, href: redirect.href })),
          ),
        Refused: (refused) =>
          fail(Option.match(Cause.findErrorOption(refused.cause), {
            onSome: (error): ActionError<E> => Matching.value(refused.phase).pipe(
              Matching.when("guard", () => new ActionGuardFailed({ intent, routeId: refused.at.id, error })),
              Matching.when("provides", () => new ActionProviderFailed({ intent, routeId: refused.at.id, error })),
              Matching.exhaustive,
            ),
            onNone: (): ActionError<E> => new ActionDefect({ intent, cause: refused.cause }),
          })),
      })
    })
    // A run published as pending always ends. One that died outside the action's own
    // effect before it saved (its optimistic change threw, say) ends as its defect: its
    // change, if it was shown, taken back. A typed failure was told already; an
    // interruption is forgotten. One that died after it saved is done, and its defect
    // goes on as it is.
    const died = (cause: Cause.Cause<ActionError<E>>) =>
      Matching.value({ saved: MutableRef.get(confirmed), told: Cause.hasInterruptsOnly(cause) || Option.isSome(Cause.findErrorOption(cause)) }).pipe(
        Matching.when({ saved: true }, () => Effect.andThen(Effect.ignoreCause(done), Effect.failCause(cause))),
        Matching.when({ told: true }, () => Effect.failCause(cause)),
        Matching.orElse(() => Effect.andThen(settleChange("takeBack"), fail(new ActionDefect({ intent, cause })))),
      )
    return yield* sent.pipe(Effect.catchCause(died), Effect.onInterrupt(() => forget), journal.operations.start)
  })

  const run = <A, E>(url: URL, intent: string, form: FormData, selection: Effect.Effect<Option.Option<Selected<A, E, Services | Scope.Scope>>>, source: unknown) =>
    Effect.suspend(() => {
      const owner = generation()
      return owned(owner.scope, Effect.andThen(Deferred.await(owner.ready),
        Effect.scopedWith((actionScope) => performAction(owner, actionScope, url, intent, form, selection, Option.fromNullishOr(source)))))
    })

  const submit = (url: URL, intent: string, form: FormData, source: unknown) =>
    run(url, intent, form, actionAt(url, intent, { _tag: "ByAddress" }), source)
  const act = <R extends Tree, K extends IntentOf<R>>(url: URL, intent: K, form: FormData, route: R) =>
    run(url, intent, form, actionAt(url, intent, { _tag: "ByRoute", route }), null)

  return { hasAction, submit, act, runAction_ }
})
