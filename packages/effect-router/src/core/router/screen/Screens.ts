import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Exit, Iterable, Layer, Match as Matching, MutableRef, Option, Result, Scope, SubscriptionRef } from "effect"
import { RouteNotFound } from "../../errors"
import { ScreenId } from "../../Ids"
import { match } from "../../route/Route"
import type { InvalidMatch, Match, MountedRoute } from "../../route/Route"
import { address } from "../reads/Addresses"
import type { ActionRunData, FailedNavigationState, Found, LayoutScreen, LoadingData, OriginErrorData, ScreenData, State } from "./State"

/** A change worked out from the state it changes: what it says besides, and its patch
 * (None: no change). */
export type Changed<A> = readonly [said: A, patch: Option.Option<Partial<State>>]

/** Protect the fields the router publishes under a route id. Data returned by the
 * app, the source element and the domain error inside a LoadFailed remain its own. */
function freezeState(state: State, previous?: State): State {
  const { screen, actions, runs, pending, linkFailure, origin } = state
  for (const changed of Option.toArray(changedFrom(screen, previous?.screen))) freezeScreen(changed, previous?.screen)
  for (const changed of Option.toArray(changedFrom(actions, previous?.actions))) {
    Object.values(changed).forEach(freezeRun)
    Object.freeze(changed)
  }
  for (const changed of Option.toArray(changedFrom(runs, previous?.runs))) {
    changed.forEach(freezeRun)
    Object.freeze(changed)
  }
  Option.map(changedFrom(pending, previous?.pending), Object.freeze)
  const failures = [
    Option.flatMap(Option.fromNullishOr(linkFailure), (one) => changedFrom(one, previous?.linkFailure)),
    Option.flatMap(Option.fromNullishOr(origin), (one) => changedFrom(one, previous?.origin)),
  ]
  for (const failure of Arr.getSomes(failures)) {
    Object.freeze(failure.error)
    Object.freeze(failure)
  }
  return Object.freeze(state)
}

/** `now`, when it is not what it was `before`: only a new value needs freezing. */
const changedFrom = <A>(now: A, before: unknown): Option.Option<A> => Option.liftPredicate(now, (now) => now !== before)

/** A field of a screen, frozen where the screen has it (a frozen `undefined` is itself). */
const freezeField = (screen: object, name: string) => Object.freeze(Reflect.get(screen, name))

function freezeScreen(screen: State["screen"], previous: State["screen"] | undefined): void {
  freezeField(screen, "params")
  freezeField(screen, "search")
  const layoutsBefore = Option.flatMap(Option.fromUndefinedOr(previous), (previous) =>
    Option.liftPredicate(Reflect.get(previous, "layouts"), Array.isArray))
  const layouts = Option.liftPredicate(Reflect.get(screen, "layouts"), Array.isArray)
  for (const changed of Option.toArray(Option.filter(layouts, (layouts) => !Option.contains(layoutsBefore, layouts)))) {
    changed.filter((layout) => !Object.isFrozen(layout)).forEach((layout) => {
      freezeField(layout, "params")
      freezeField(layout, "search")
      freezeField(layout, "resources")
      Object.freeze(layout)
    })
    Object.freeze(changed)
  }
  freezeField(screen, "resources")
  freezeField(screen, "error")
  Object.freeze(screen)
}

function freezeRun(run: ActionRunData): void {
  for (const open of Option.toArray(Option.liftPredicate(run, (run) => !Object.isFrozen(run)))) {
    Object.freeze(open.input)
    Object.freeze(open.error)
    Object.freeze(open)
  }
}

/** The router's state and who draws it: the one SubscriptionRef it is kept in, the
 * screens it numbers, and the drawers called synchronously on each change. */
export const make = Effect.fnUntraced(function*(routes: ReadonlyArray<MountedRoute>, initialUrl: URL) {
  // Called synchronously on each change: a renderer that draws inside the commit
  // must find the screen drawn when it returns, which a Stream's subscriber, a
  // fiber, cannot do.
  const drawers = new Map<(state: State) => void, boolean>()
  const scope = yield* Scope.Scope
  /** What owns the app's work for the screen on display (`router.forScreen`): it lives
   * as long as that screen's id, through any update in place. Another screen gets an
   * owner of its own before anyone hears of it, so work started for it as soon as it
   * is heard is never ended with the screen before. Its work ends all at once: one
   * piece that takes its time to end holds back none of the rest. */
  const screenOwner = () => Scope.makeUnsafe("parallel")
  const owner = MutableRef.make(screenOwner())
  yield* Effect.addFinalizer(() => Effect.suspend(() => Scope.close(MutableRef.get(owner), Exit.void)))
  /** Runs the effect for the screen on display, until that screen ends. */
  const forScreen = <A, E>(effect: Effect.Effect<A, E>) => Effect.suspend(() => Effect.forkIn(effect, MutableRef.get(owner)))
  const screens = MutableRef.make(0)
  const nextScreen = (): ScreenId => ScreenId.make(MutableRef.incrementAndGet(screens))

  const loading = (url: URL, found: Found): LoadingData =>
    ({ _tag: "Loading", screenId: nextScreen(), href: address(url), routeId: found.route.id, params: found.params, search: found.search })
  const notFound = (url: URL): ScreenData => {
    const href = address(url)
    return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
  }
  const invalid = (url: URL, found: InvalidMatch): ScreenData =>
    ({ _tag: "Invalid", screenId: nextScreen(), href: address(url), routeId: found.route.id, error: found.error })
  const failed = (url: URL, at: Match, error: OriginErrorData, layouts: ReadonlyArray<LayoutScreen>): ScreenData =>
    ({ _tag: "Failed", screenId: nextScreen(), href: address(url), routeId: at.route.id, params: at.params, search: at.search, error, layouts })

  // The router's state: one SubscriptionRef, the only place it is kept.
  const ref = yield* SubscriptionRef.make(freezeState({
    // The screen a document starts on, before anything of it is loaded.
    screen: Option.match(yield* match(routes, initialUrl), {
      onNone: () => notFound(initialUrl),
      onSome: (found) => Matching.valueTags(found, {
        Decoded: (found): ScreenData => loading(initialUrl, found),
        Invalid: (found) => invalid(initialUrl, found),
      }),
    }),
    pending: null,
    linkFailure: null,
    origin: null,
    actions: {},
    runs: [],
    source: "network",
  }))
  const now = () => SubscriptionRef.getUnsafe(ref)

  /** What failed as a state was drawn: the renderer's own drawing (the first of
   * them), and what observers of the state threw. */
  interface Drawn {
    readonly render: Option.Option<Cause.Cause<never>>
    readonly observers: ReadonlyArray<unknown>
  }
  const nothingDrawn: Drawn = { render: Option.none(), observers: [] }
  // The state the drawers were last called with: a state is drawn once.
  const lastDrawn = MutableRef.make(Option.none<State>())
  /** Calls every drawer with the state as it is now, in one synchronous step, and
   * says what failed. A fiber may yield between its change and its drawing, and
   * another change be made and drawn meanwhile: drawn from the state there is, never
   * from the one it made, an older screen is never drawn over a newer one. */
  const drawNow = Effect.sync((): Drawn => {
    const state = now()
    const again = Option.exists(MutableRef.getAndSet(lastDrawn, Option.some(state)), (last) => last === state)
    // The drawers themselves, not a copy of them: one a drawing adds or removes is
    // heard in this very step.
    const heard: Iterable<readonly [(state: State) => void, boolean]> = Bool.match(again, { onTrue: () => [], onFalse: () => drawers })
    const failures = Arr.fromIterable(Iterable.flatMap(heard, ([drawer, renders]) =>
      Option.toArray(Option.map(Result.getFailure(Result.try(() => drawer(state))), (error) => ({ renders, error })))))
    return {
      render: Option.map(Arr.findFirst(failures, (failure) => failure.renders), (failure) => Cause.die(failure.error)),
      observers: failures.filter((failure) => !failure.renders).map((failure) => failure.error),
    }
  })

  /** Changes the state in one step, the change worked out from the state it
   * changes (None: no change), draws what it made, and gives what the change says
   * besides. Read and written apart, two changes at once could each write over the
   * other's. */
  const update = Effect.fnUntraced(function*<A>(change: (state: State) => readonly [A, Option.Option<State>], afterDraw?: (result: A) => Effect.Effect<void>) {
    const [said, changed, retired] = yield* SubscriptionRef.modifySome(ref, (state) => {
      const [said, next] = change(state)
      // Another screen: its own owner, in the same step that makes it the state.
      const retired = Option.map(
        Option.filter(next, (next) => next.screen.screenId !== state.screen.screenId),
        () => MutableRef.getAndSet(owner, screenOwner()),
      )
      return [[said, Option.isSome(next), retired] as const, Option.map(next, (publication) => freezeState(publication, state))] as const
    })
    // What was run for the screen before ends with it, told at once (its interruption
    // is started here, not awaited); only its owner is closed. One updated in place
    // keeps it.
    yield* Effect.forEach(
      Option.toArray(retired),
      (retired) => Effect.forkIn(Scope.close(retired, Exit.void), scope, { startImmediately: true }),
      { discard: true },
    )
    const drawn = yield* Bool.match(changed, { onTrue: () => drawNow, onFalse: () => Effect.succeed(nothingDrawn) })
    // A renderer failure does not roll back the published state: its resource
    // bindings must still start their deliveries before we propagate that failure.
    yield* Option.match(Option.fromUndefinedOr(afterDraw), { onNone: () => Effect.void, onSome: (after) => after(said) })
    yield* Effect.forEach(drawn.observers, (error) => Effect.logError("Router observer failed", error), { discard: true })
    yield* Option.match(drawn.render, { onNone: () => Effect.void, onSome: (cause) => Effect.failCause(cause) })
    return said
  })
  const modify = <A>(change: (state: State) => Changed<A>, afterDraw?: (result: A) => Effect.Effect<void>) =>
    update((state) => {
      const [said, patch] = change(state)
      return [said, Option.map(patch, (patch) => ({ ...state, ...patch }))]
    }, afterDraw)

  const publishFailure = (patch: Partial<State> & Pick<FailedNavigationState, "linkFailure">) =>
    update((state) => {
      const publication = { ...state, ...patch }
      return [publication, Option.some(publication)]
    })

  const publishWith = (change: (state: State) => Option.Option<Partial<State>>) =>
    modify((state): Changed<void> => [undefined, change(state)])
  const publish = (patch: Partial<State>) => publishWith(() => Option.some(patch))
  return { drawers, forScreen, nextScreen, loading, notFound, invalid, failed, ref, now, modify, publishWith, publish, publishFailure }
})

export type Screens = Effect.Success<ReturnType<typeof make>>

/** The router's state, as the pieces of its engine read and change it. One per router:
 * `Router.make` builds it, nothing outside the package provides it. */
export class ScreenState extends Context.Service<ScreenState, Screens>()("effect-router/router/ScreenState") {}

export const layer = (routes: ReadonlyArray<MountedRoute>, initialUrl: URL) => Layer.effect(ScreenState, make(routes, initialUrl))
