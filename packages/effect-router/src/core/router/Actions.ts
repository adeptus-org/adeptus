import { Array as Arr, Boolean as Bool, Cause, Context, Deferred, Effect, Exit, FiberSet, Match as Matching, MutableRef, Option, Predicate, Record as Rec, Ref, Schema, Scope } from "effect"
import { Navigation } from "../../navigation/Navigation"
import { Store } from "../Store"
import type { PatchId } from "../Store"
import { ActionDefect, ActionFailed, ActionGuardFailed, ActionRedirected, InvalidActionInput, RouteNotFound, validationIssues } from "../errors"
import { RunId } from "../Ids"
import { FormFields, matchChain, runnable, selectRoute } from "../Route"
import type { AnyRoute, FormFields as FormFieldsType, MountedRoute } from "../Route"
import { unsafeCoerce } from "../coerce"
import { detached } from "../services"
import { actionKeyOf, address, dataKeyOf } from "./Addresses"
import type * as Branches from "./Branches"
import { owned } from "./Generations"
import type { Generation } from "./Generations"
import { branchOf } from "./Loads"
import { pageOf } from "./Parts"
import type * as Runs from "./Runs"
import { layoutsOf } from "./State"
import type { ActionErrorData, ActionRunData, State } from "./State"

// The actions a screen sends: each run through its branch's guards, told as it goes.

/** The intent a posted form names, if it names one. */
export const intentOf = (formData: FormData): Option.Option<string> => Option.liftPredicate(formData.get("intent"), Predicate.isString)

/** Runs the actions sent from the screen: each through its branch's guards first, with
 * the services they give, its optimistic change shown and taken back if it fails. */
export const make = Effect.fnUntraced(function*<Services>(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  readonly now: () => State
  readonly generation: () => Generation
  readonly guardBranch: Effect.Success<ReturnType<typeof Branches.make<Services>>>["guardBranch"]
  readonly refreshBehind: Effect.Effect<void>
  readonly runs: ReturnType<typeof Runs.make>
}) {
  const backend = yield* Navigation
  const store = yield* Store
  const scope = yield* Scope.Scope
  const { routes, now, generation, guardBranch, refreshBehind } = deps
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
  const actionAt = (url: URL, intent: string) =>
    Effect.map(matchChain(routes, url), (chain) =>
      Option.flatMap(Option.flatMap(chain, branchOf), (branch) =>
        Arr.findLast(branch, (at, index) =>
          Option.map(Rec.get(at.route.actionsOf, intent), (declared) => ({
            at,
            action: runnable<Services>(declared),
            branch: branch.slice(0, index + 1),
          })))))

  const performAction = Effect.fn("Router.performAction")(function*(
    actionScope: Scope.Scope,
    url: URL,
    intent: string,
    formData: FormData,
    /** Asked of one route: the address has to be that route's, or one under it. */
    of: Option.Option<AnyRoute>,
    /** What sent it, if anything did. */
    source: Option.Option<{}>,
  ) {
    const href = address(url)
    const { action, at, branch } = yield* Option.match(
      Option.filter(yield* actionAt(url, intent), (found) => !Option.exists(of, (route) => found.at.route.descriptor !== route)),
      { onNone: () => Effect.fail(new RouteNotFound({ href })), onSome: (found) => Effect.succeed(found) },
    )
    // By path: a form posts to its page's path, whatever query the page was opened with.
    const actionKey = actionKeyOf(url, intent)
    // Told only in the session it was sent in: once another starts, nothing of it is.
    const { tell, untell } = deps.runs.ofSession()
    const id = RunId.make(yield* Ref.updateAndGet(mutations, (n) => n + 1))
    // The form's text fields, but the intent: what the action's own schema decodes.
    // Only text fields are taken, so they always decode: a failure here is a bug.
    const fields: FormFieldsType = yield* Schema.decodeUnknownEffect(FormFields)(
      Object.fromEntries([...formData].filter(([name, value]) => name !== "intent" && Predicate.isString(value))),
    ).pipe(Effect.orDie)
    const say = (status: ActionRunData["status"], error: Option.Option<ActionErrorData>) => {
      const run: ActionRunData = { id, routeId: at.route.id, source: Option.getOrNull(source), intent, href, status, input: fields, error: Option.getOrNull(error) }
      // The page's summary of the intent holds no element: only `runs` does, and lets it
      // go with its screen. Both change in one publication.
      return tell(actionKey, source, run)
    }
    const fail = (error: ActionErrorData) => Effect.andThen(say("error", Option.some(error)), Effect.fail(error))
    const key = dataKeyOf(at, url)
    // Whether the optimistic change is shown and not yet settled: what a failure
    // or an interruption takes back, and a success keeps, once.
    const patched = MutableRef.make(Option.none<PatchId>())
    const settlePatch = (how: (key: string, id: PatchId) => Effect.Effect<void>) =>
      Effect.suspend(() => Option.match(MutableRef.getAndSet(patched, Option.none()), { onNone: () => Effect.void, onSome: (patch) => how(key, patch) }))
    const actionGeneration = generation()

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
            Effect.andThen(settlePatch(store.unpatch), untell(actionKey, source, id)),
            Effect.sync(() => generation() === actionGeneration),
          ),
      })
    )

    /** The action itself, once its branch's guards let it through: with what they
     * gave over the app's services. */
    const run = (context: Context.Context<never>) =>
      Effect.gen(function*() {
        // The action's schema may be asynchronous, and needs no services.
        const input = yield* Option.match(Option.fromNullishOr(action.input), {
          onNone: () => Effect.succeed<unknown>(fields),
          onSome: (schema) =>
            Schema.decodeUnknownEffect(schema, { errors: "all" })(fields).pipe(
              Effect.catch((error) => fail(new InvalidActionInput({ intent, issue: error.message, issues: validationIssues(error.issue) }))),
            ),
        })
        // Shown at once, on every screen with this key, and taken back alone if it fails
        // or is interrupted. Only over a value memory holds: a relative change applied
        // to a value not loaded yet could count twice once the load brings it.
        for (const optimistic of Option.toArray(Option.fromNullishOr(action.optimistic))) {
          MutableRef.set(patched, yield* store.patch(key, (data) => optimistic({ input, data })))
        }
        // The action's own effect, with what it needs: the services of the routes.
        const made: Effect.Effect<unknown, unknown, Services> = Effect.suspend(() =>
          action.run({ input, params: at.params, search: at.search, formData })
        )
        // In a scope of its own: what the action acquires is released when it ends.
        // Interrupted while it runs, it is forgotten; once it has ended, what it ended
        // as is told whole.
        return yield* Effect.uninterruptibleMask((restore) =>
          Effect.flatMap(Effect.exit(restore(Effect.scoped(
            made.pipe(Effect.provide(unsafeCoerce<Context.Context<Services>>(context))),
          ))), (exit) => Exit.match(exit, {
          onFailure: (cause) =>
            Bool.match(Cause.hasInterruptsOnly(cause), {
              // Interrupted from within (the action's own effect stopped itself): the same.
              onTrue: () => Effect.interrupt,
              onFalse: () =>
                Effect.andThen(
                  settlePatch(store.unpatch),
                  fail(Option.match(Cause.findErrorOption(cause), {
                    onSome: (error): ActionErrorData => new ActionFailed({ intent, error }),
                    onNone: (): ActionErrorData => new ActionDefect({ intent, cause }),
                  })),
                ),
            }),
          // Made: the change becomes part of the value, so nothing flickers back. What it
          // made old (named keys and tags) loads again before it is drawn next; what is
          // on screen loads again now, behind it, as the safety net for what nobody named.
          onSuccess: (result) =>
            Effect.gen(function*() {
              MutableRef.set(confirmed, true)
              yield* settlePatch(store.keep)
              // Saved already: an `invalidates` that throws is logged, and the action is
              // still done. Nothing named is made old, and what is on screen loads
              // again behind it, as for what nobody named: it never runs again.
              const named = yield* Effect.try(() => action.invalidates?.({ input, params: at.params, search: at.search, result }) ?? []).pipe(
                Effect.catchCause((cause) =>
                  Effect.as(Effect.logError("An action was saved, but its invalidates threw: what is on screen loads again.", cause), [])),
              )
              // Every key named is made old, on screen too: its version moves, so a load
              // that started before this save is never joined nor kept as fresh, and a
              // refresh that fails leaves it old for the next visit.
              const shownNow = now().screen
              const onScreen = new Set([...layoutsOf(shownNow), ...Option.toArray(pageOf(shownNow))].map((part) => part.key))
              yield* store.expire(named)
              yield* done
              // A key on screen made old is loaded again behind it as the store tells it
              // (`Following`); with none, what is on screen loads again here, once.
              yield* Effect.when(
                Effect.forkIn(refreshBehind, generation().scope),
                Effect.sync(() => !named.some((name) => onScreen.has(name))),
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
      return yield* Matching.valueTags(yield* guardBranch(branch, url, actionScope, false), {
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
            onSome: (error): ActionErrorData => new ActionGuardFailed({ intent, routeId: refused.at.id, error }),
            onNone: (): ActionErrorData => new ActionDefect({ intent, cause: refused.cause }),
          })),
      })
    })
    // A run published as pending always ends. One that died outside the action's own
    // effect before it saved (its optimistic change threw, say) ends as its defect: its
    // change, if it was shown, taken back. A typed failure was told already; an
    // interruption is forgotten. One that died after it saved is done, and its defect
    // goes on as it is.
    const died = (cause: Cause.Cause<ActionErrorData>) =>
      Matching.value({ saved: MutableRef.get(confirmed), told: Cause.hasInterruptsOnly(cause) || Option.isSome(Cause.findErrorOption(cause)) }).pipe(
        Matching.when({ saved: true }, () => Effect.andThen(Effect.ignoreCause(done), Effect.failCause(cause))),
        Matching.when({ told: true }, () => Effect.failCause(cause)),
        Matching.orElse(() => Effect.andThen(settlePatch(store.unpatch), fail(new ActionDefect({ intent, cause })))),
      )
    return yield* sent.pipe(Effect.catchCause(died), Effect.onInterrupt(() => forget))
  })

  const runAction = (url: URL, intent: string, form: FormData, route: Option.Option<AnyRoute>, source: unknown) =>
    Effect.suspend(() => {
      const owner = generation()
      return owned(owner.scope, Effect.andThen(Deferred.await(owner.ready),
        Effect.scopedWith((actionScope) => performAction(actionScope, url, intent, form, route, Option.fromNullishOr(source)))))
    })

  return { hasAction, runAction, runAction_ }
})
