import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  FiberSet,
  Match as Matching,
  MutableRef,
  Option,
  Record as Rec,
  Ref,
  Result,
  Schema,
  Scope,
} from "effect"
import { Navigation, navigateOptions, RouterInfo } from "../../Navigation"
import * as AfterSave from "./AfterSave"
import {
  ActionDefect,
  ActionFailed,
  ActionGuardFailed,
  ActionProviderFailed,
  ActionRedirected,
  ActionRequestFailed,
  InvalidActionInput,
  RouteNotFound,
  validationIssues,
} from "../../errors"
import { type DataKey, RunId } from "../../Ids"
import {
  addressChain,
  contractOf,
  formFields,
  prepareAddress,
  prepareFormAction,
  nodeOf,
  rootsOf,
  selectRoute,
} from "../../route/Route"
import { FormRequestError, ReceiveRedirect } from "../../route/FormAction"
import { replaceUndrawn, reportBackground } from "../Background"
import type {
  ActionErrorOf,
  ActionFailureOf,
  ActionResultOf,
  AnyRoute,
  AsLayout,
  BuiltAction,
  DecodedAddress,
  IntentOf,
  RouteTree,
  Values,
} from "../../route/Route"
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
import type { KeysShown } from "../resources/KeysShown"
import type { RefreshPolicy } from "../resources/Refreshes"
import type { Refreshing } from "../resources/Refresh"
import { RouterNavigations } from "../navigation/Navigations"
import { ScreenState } from "../screen/Screens"
import type { ActionRunData } from "../screen/State"
import { MatchIds, type MountedAddress } from "../screen/Matches"
import type { Cache } from "../../cache/CachePort"
import { invalidatedName } from "../../query/RouteQuery"
import type { Loads } from "../../loads/Loads"

// The actions a screen sends: each run through its branch's guards, told as it goes.

interface ActionRuntime<Tree extends AnyRoute> {
  readonly hasAction: (url: URL, intent: string) => boolean
  readonly submit: (
    url: URL,
    intent: string,
    form: FormData,
    source: unknown,
  ) => Effect.Effect<unknown, ActionError<ActionErrorOf<Tree>> | RouteNotFound>
  readonly act: <R extends Tree, K extends IntentOf<R>>(
    url: URL,
    intent: K,
    form: FormData,
    route: R,
  ) => Effect.Effect<ActionResultOf<R, K>, ActionError<ActionFailureOf<R, K>> | RouteNotFound>
  readonly runAction_: (effect: Effect.Effect<unknown>) => void
}

/** Runs the actions sent from the screen: each authorized by its guards and run
 * with the services its Layers provide, its optimistic change shown and taken back if it fails. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* <
  Services,
  Rt extends AnyRoute,
  Layouts extends AnyRoute,
>(deps: {
  readonly tree: RouteTree<Rt, unknown, unknown, Layouts>
  /** Actions run with the services of their authorized branch. */
  readonly openAction: Effect.Success<ReturnType<typeof Branches.make<Services>>>["openAction"]
}): Effect.fn.Return<
  ActionRuntime<Rt | AsLayout<Layouts>>,
  never,
  | Navigation
  | Cache
  | Loads
  | Scope.Scope
  | Lifetimes
  | ActionRuns
  | OptimisticChanges
  | KeysShown
  | Refreshing
  | RefreshPolicy
  | JournalWriter
  | RouterNavigations
  | ScreenState
  | MatchIds
> {
  type Tree = Rt | AsLayout<Layouts>
  const backend = yield* Navigation
  const navigations = yield* RouterNavigations
  const { now } = yield* ScreenState
  const afterSave = yield* AfterSave.make()
  const scope = yield* Scope.Scope
  const { generation } = yield* Lifetimes
  const { identifyAddress } = yield* MatchIds
  const runs = yield* ActionRuns
  const optimism = yield* OptimisticChanges
  const journal = yield* JournalWriter
  const timings = (yield* RouterJournal).actionTimings === true
  const chaos = yield* RouterChaos
  const { openAction } = deps
  const routes = rootsOf(deps.tree)
  const mutations = yield* Ref.make(0)
  const actionFibers = yield* FiberSet.make<unknown, unknown>()
  const runAction_ = yield* detached(FiberSet.runtime(actionFibers)<never>())

  /** Whether a route of the address's chain has an action of this name: what the
   * browser's form is claimed by, before any params are decoded. */
  const hasAction = (url: URL, intent: string) =>
    Option.exists(selectRoute(routes, url.pathname), (chain) =>
      [chain.page, ...chain.layouts].some(({ route }) => Rec.has(route.actionsOf, intent)),
    )

  /** The route of the chain that has an action of this name, with its params decoded:
   * the only one, since a branch declares an intent once (`InvalidRoutes`). */
  interface Selected<A, E, R> {
    readonly at: DecodedAddress
    readonly action: BuiltAction<Values, unknown, Values, A, E, R>
    readonly branch: ReadonlyArray<MountedAddress>
  }
  // A form may target any action in this tree. A typed request additionally checks
  // the exact route descriptor before allowing the action's result and error out.
  type ByAddress = { readonly _tag: "ByAddress" }
  type ByRoute<R> = { readonly _tag: "ByRoute"; readonly route: R }
  function actionAt(
    url: URL,
    intent: string,
    target: ByAddress,
  ): Effect.Effect<Option.Option<Selected<unknown, ActionErrorOf<Tree>, Services | Scope.Scope>>>
  function actionAt<R extends Tree, K extends IntentOf<R>>(
    url: URL,
    intent: K,
    target: ByRoute<R>,
  ): Effect.Effect<Option.Option<Selected<ActionResultOf<R, K>, ActionFailureOf<R, K>, Services | Scope.Scope>>>
  function actionAt(
    url: URL,
    intent: string,
    target: ByAddress | ByRoute<Tree>,
  ): Effect.Effect<Option.Option<Selected<unknown, unknown, unknown>>> {
    const accepts = Matching.valueTags(target, {
      ByAddress: () => (_at: DecodedAddress) => true,
      ByRoute:
        ({ route }) =>
        (at: DecodedAddress) =>
          Option.exists(nodeOf(deps.tree, route), ({ descriptor }) => descriptor === at.route.descriptor),
    })
    return Effect.map(addressChain(routes, url), (chain) =>
      Option.flatMap(Option.flatMap(chain, branchOf), (branch) =>
        Arr.findLast(branch, (at, index) =>
          Option.filter(Rec.get(at.route.actionsOf, intent), () => accepts(at)).pipe(
            Option.map((action) => ({ at, action, branch: branch.slice(0, index + 1).map(identifyAddress) })),
          ),
        ),
      ),
    )
  }

  /** What a run's request came back with: how its effect ended, what the server
   * measured of it, and where its server said to go next, when it said. Told as values
   * once the request is over. */
  interface Sent<S, Err> {
    readonly exit: Exit.Exit<S, Err>
    readonly server: Option.Option<ServerTiming>
    readonly destination: Option.Option<URL>
  }

  /** Sends a request in a scope of its own, so what it acquires is released when it
   * ends, and gives back how it ended with what its server told along the way: a
   * form's redirect and, when asked for, its timing. Only the request itself is
   * interruptible (`restore`, of the caller's uninterruptible region): once it has
   * ended, what it ended as is told whole. The request tells them through callbacks,
   * which only this request's own cells hear. */
  const send = <S, Err, R>(
    request: Effect.Effect<S, Err, R>,
    follows: boolean,
    restore: <A, Fails, Needs>(effect: Effect.Effect<A, Fails, Needs>) => Effect.Effect<A, Fails, Needs>,
  ): Effect.Effect<Sent<S, Err>, never, Exclude<R, Scope.Scope>> =>
    Effect.suspend(() => {
      const server = MutableRef.make(Option.none<ServerTiming>())
      const destination = MutableRef.make(Option.none<URL>())
      const told = follows
        ? Effect.provideService(request, ReceiveRedirect, (to) => MutableRef.set(destination, Option.some(to)))
        : request
      const timed = timings
        ? Effect.provideService(told, ReceiveTiming, (timing) => MutableRef.set(server, Option.some(timing)))
        : told
      return Effect.map(Effect.exit(restore(Effect.scoped(timed))), (exit) => ({
        exit,
        server: MutableRef.get(server),
        destination: MutableRef.get(destination),
      }))
    })

  /** What an action's failure is told as: an interruption from within stays one; a
   * request that did not come back is no refusal of the action's own; the action's
   * declared error is its refusal; anything else, a chaos rule's failure included, is
   * its defect. */
  const failureOf = <E>(intent: string, cause: Cause.Cause<E | ChaosError>): Option.Option<ActionError<E>> => {
    if (Cause.hasInterruptsOnly(cause)) return Option.none()
    return Option.some(
      Option.match(
        Option.filter(Cause.findErrorOption(cause), (error): error is E => !Schema.is(ChaosError)(error)),
        {
          onSome: (error): ActionError<E> =>
            Schema.is(FormRequestError)(error)
              ? new ActionRequestFailed({ intent, status: error.status, message: error.message })
              : new ActionFailed({ intent, error }),
          onNone: (): ActionError<E> => new ActionDefect({ intent, cause }),
        },
      ),
    )
  }

  /** What a guard's refusal of an action is told as. */
  const refusalOf = <E>(
    intent: string,
    refused: {
      readonly phase: "guard" | "provides"
      readonly at: { readonly id: string }
      readonly cause: Cause.Cause<unknown>
    },
  ): ActionError<E> =>
    Option.match(Cause.findErrorOption(refused.cause), {
      onSome: (error): ActionError<E> =>
        Matching.value(refused.phase).pipe(
          Matching.when("guard", () => new ActionGuardFailed({ intent, routeId: refused.at.id, error })),
          Matching.when("provides", () => new ActionProviderFailed({ intent, routeId: refused.at.id, error })),
          Matching.exhaustive,
        ),
      onNone: (): ActionError<E> => new ActionDefect({ intent, cause: refused.cause }),
    })

  /** What an action named as made old by a save, as the store's keys and tags: one that
   * throws, or names arguments that do not encode, names nothing, and the whole screen
   * loads again behind it, as for an action that names nothing. It never runs again. */
  const namedBy = (invalidates: () => Option.Option<ReadonlyArray<Parameters<typeof invalidatedName>[0]>>) =>
    Effect.try(invalidates).pipe(
      Effect.flatMap((said) => Effect.transposeOption(Option.map(said, (all) => Effect.forEach(all, invalidatedName)))),
      Effect.catchCause((cause) =>
        Effect.as(
          Effect.logError("An action was saved, but its invalidates threw: what is on screen loads again.", cause),
          Option.none<ReadonlyArray<string>>(),
        ),
      ),
    )

  const performAction = Effect.fn("Router.performAction")(function* <A, E>(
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
    const entry = yield* backend.currentEntryId
    const navigation = navigations.latest()
    const { tell, untell } = runs.ofSession(isCurrent)
    const href = address(url)
    const { action, at, branch } = yield* Option.match(yield* selection, {
      onNone: () => Effect.fail(new RouteNotFound({ href })),
      onSome: (found) => Effect.succeed(found),
    })
    // By path: a form posts to its page's path, whatever query the page was opened with.
    const actionKey = actionKeyOf(url, intent)
    const id = RunId.make(yield* Ref.updateAndGet(mutations, (n) => n + 1))
    // Whether the screen this run was sent from is still the one shown, and this run its
    // latest of the intent: what a redirect of this run, its guard's or its server's,
    // needs to lead anywhere. A navigation, or a newer run, since it was sent owns the
    // screen now, and an older run never decides where a newer one goes.
    const ownsScreen = Effect.map(
      backend.currentEntryId,
      (current) =>
        isCurrent() && entry === current && navigation === navigations.latest() && now().actions[actionKey]?.id === id,
    )
    // The form's text fields, but the intent: what the action's own schema decodes.
    const fields = formFields(formData)
    type Update =
      | { readonly status: "pending" }
      | { readonly status: "error"; readonly error: ActionError<E> }
      | { readonly status: "done"; readonly result: A }
    /** Tells the run as it is now, with what the server measured of it when it said. */
    const say = (update: Update, server: Option.Option<ServerTiming>) => {
      const { status } = update
      const run: ActionRunData = {
        id,
        routeId: at.route.id,
        source: Option.getOrNull(source),
        intent,
        href,
        input: fields,
        error: null,
        ...update,
      }
      // The page's summary of the intent holds no element: only `runs` does, and lets it
      // go with its screen. Both change in one publication.
      return Effect.andThen(
        journal.write({
          _tag: "ActionRun",
          run: id,
          route: at.route.id,
          intent,
          href,
          status,
          ...(status === "pending" ? { fields } : {}),
          ...Option.match(server, { onNone: () => ({}), onSome: (timing) => ({ server: timing }) }),
        }),
        tell(actionKey, source, run),
      )
    }
    const fail = (error: ActionError<E>, server = Option.none<ServerTiming>()) =>
      Effect.andThen(say({ status: "error", error }, server), Effect.fail(error))
    // A plain write needs only its authorized address. Only an optimistic
    // projection consumes the identity of the data it changes.
    const own = yield* Ref.make(Option.none<DataKey>())
    // The optimistic change this run shows on screen, if it shows one: what a failure
    // or an interruption takes back, and a success keeps. Settling a change never
    // shown, or settled already, does nothing.
    const settleChange = (how: Settle) =>
      Effect.flatMap(
        Ref.get(own),
        Option.match({
          onNone: () => Effect.void,
          onSome: (key) => optimism.settle(id, key, how),
        }),
      )

    // Without this change, those of other runs may make what the screen cannot draw: that
    // is the screen's failure, and this run still ends as it did.
    const takeBack = Effect.catchCause(
      settleChange("takeBack"),
      reportBackground("An optimistic change could not be taken back"),
    )

    // The single publication of a successful save, once it is saved. Cleanup and defect
    // handling can finish it even if revalidation or drawing fails.
    const confirmed = yield* Ref.make(Option.none<Effect.Effect<void>>())
    // An interrupted action is no failure of the app's: this run's change is taken
    // back, and it is no longer pending, as if it had never been sent. It covers the
    // whole life of the run from its pending on, its input's decoding included.
    // Interrupted once saved (as its upkeep ends), it is still done: a saved change is
    // never taken back from what the page shows.
    const forget = Effect.flatMap(
      Ref.get(confirmed),
      Option.match({
        onSome: (done) => done,
        onNone: () =>
          Effect.when(
            Effect.andThen(
              Effect.andThen(
                takeBack,
                journal.write({ _tag: "ActionRun", run: id, route: at.route.id, intent, href, status: "forgotten" }),
              ),
              untell(actionKey, source, id),
            ),
            Effect.sync(isCurrent),
          ),
      }),
    )

    /** The action's input, decoded by its own schema (which may be asynchronous, and
     * needs no services), and its optimistic change shown. */
    const decode = Effect.gen(function* () {
      const prepared = yield* prepareFormAction(action, {
        url,
        intent,
        fields,
        params: at.params,
        search: at.search,
        formData,
      }).pipe(
        Effect.catch((error) =>
          fail(new InvalidActionInput({ intent, issue: error.message, issues: validationIssues(error.issue) })),
        ),
      )
      yield* Option.match(Option.fromNullishOr(prepared.optimistic), {
        onNone: () => Effect.void,
        onSome: (change) =>
          Effect.gen(function* () {
            const match = yield* prepareAddress(at, url)
            const key = yield* Result.match(match.prepared, {
              onSuccess: () => Effect.sync(() => dataKeyOf(match, url)),
              onFailure: ({ cause }) => fail(new ActionDefect({ intent, cause })),
            })
            yield* Ref.set(own, Option.some(key))
            yield* optimism.apply(id, key, change)
          }),
      })
      return prepared
    })

    /** Saved: the change stays on screen until a load replaces it, so nothing flickers
     * back. What it made old (named keys and tags, and what was built from them) loads
     * again: now what is on screen, behind it, and the rest before it is drawn next. An
     * action that names nothing cannot say what it changed: the whole screen loads again. */
    const saved = (result: A, invalidates: Parameters<typeof namedBy>[0], sent: Omit<Sent<unknown, unknown>, "exit">) =>
      Effect.gen(function* () {
        const done = yield* Effect.cached(say({ status: "done", result }, sent.server))
        yield* Ref.set(confirmed, Option.some(done))
        yield* settleChange("keep")
        yield* afterSave({
          done,
          named: yield* namedBy(invalidates),
          own: yield* Ref.get(own),
          destination: sent.destination,
          scope: owner.scope,
          isCurrent,
          ownsScreen,
        })
        return result
      })

    /** Runs the action with its level's services, once its guards let it through. */
    const run = (context: Context.Context<Services>) =>
      Effect.gen(function* () {
        const prepared = yield* decode
        const request = Bool.match(chaos.enabled, {
          onFalse: () => prepared.run,
          onTrue: () => chaos.intercept("action", at.route.id, intent)(prepared.run),
        }).pipe(Effect.provide(context))
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.flatMap(send(request, action[contractOf] !== undefined, restore), (sent) =>
            Exit.match(sent.exit, {
              onSuccess: ({ result, invalidates }) => saved(result, invalidates, sent),
              onFailure: (cause) =>
                Option.match(failureOf<E>(intent, cause), {
                  // Interrupted from within (the action's own effect stopped itself): forgotten.
                  onNone: () => Effect.interrupt,
                  onSome: (error) => Effect.andThen(takeBack, fail(error, sent.server)),
                }),
            }),
          ),
        )
      })

    /** The guards of its route's branch first, as a navigation to it would run them: an
     * action sent straight to a guarded address is refused, or led elsewhere, before
     * its input is read or its effect runs. */
    const authorized = Effect.gen(function* () {
      yield* say({ status: "pending" }, Option.none())
      return yield* Matching.valueTags(yield* openAction(branch, url, actionScope), {
        Open: ({ context }) => run(context),
        // A guard that answers once the screen has moved on leads nowhere: the action
        // is refused all the same, but where the screen goes is no longer its to say.
        Redirect: (redirect) =>
          Effect.andThen(
            Effect.forkIn(
              Effect.when(
                Effect.asVoid(
                  backend.navigate(
                    new URL(redirect.href, url).href,
                    navigateOptions("push", RouterInfo.make({ redirects: 1 })),
                  ),
                ),
                ownsScreen,
              ),
              scope,
            ),
            fail(new ActionRedirected({ intent, href: redirect.href })),
          ),
        Refused: (refused) => fail(refusalOf<E>(intent, refused)),
      })
    })
    // A run published as pending always ends. One that died outside the action's own
    // effect before it saved (its optimistic change threw, say) ends as its defect: its
    // change, if it was shown, taken back. A typed failure was told already; an
    // interruption is forgotten. One that died after it saved is done, and its defect
    // goes on as it is: a screen that cannot draw what was saved shows its failure.
    const died = (cause: Cause.Cause<ActionError<E>>) =>
      Effect.flatMap(
        Ref.get(confirmed),
        Option.match({
          onSome: (done) =>
            Effect.ignoreCause(done).pipe(
              Effect.andThen(replaceUndrawn(cause)),
              Effect.andThen(Effect.failCause(cause)),
            ),
          onNone: () =>
            Bool.match(Cause.hasInterruptsOnly(cause) || Option.isSome(Cause.findErrorOption(cause)), {
              onTrue: () => Effect.failCause(cause),
              onFalse: () => Effect.andThen(takeBack, fail(new ActionDefect({ intent, cause }))),
            }),
        }),
      )
    return yield* authorized.pipe(
      Effect.catchCause(died),
      Effect.onInterrupt(() => forget),
      journal.operations.start,
    )
  })

  const run = <A, E>(
    url: URL,
    intent: string,
    form: FormData,
    selection: Effect.Effect<Option.Option<Selected<A, E, Services | Scope.Scope>>>,
    source: unknown,
  ) =>
    Effect.suspend(() => {
      const owner = generation()
      return owned(
        owner.scope,
        Effect.andThen(
          Deferred.await(owner.ready),
          Effect.scopedWith((actionScope) =>
            performAction(owner, actionScope, url, intent, form, selection, Option.fromNullishOr(source)),
          ),
        ),
      )
    })

  const submit = (url: URL, intent: string, form: FormData, source: unknown) =>
    run(url, intent, form, actionAt(url, intent, { _tag: "ByAddress" }), source)
  const act = <R extends Tree, K extends IntentOf<R>>(url: URL, intent: K, form: FormData, route: R) =>
    run(url, intent, form, actionAt(url, intent, { _tag: "ByRoute", route }), null)

  return { hasAction, submit, act, runAction_ }
})
