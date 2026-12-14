import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Exit, FiberSet, Iterable, Layer, Match as Matching, MutableRef, Option, Ref, Result, Scope, SubscriptionRef } from "effect"
import type { Chain } from "../../route/Route"
import type { NavigationId } from "../../Ids"
import type { ScreenReason } from "../../journal/Event"
import * as RouterTiming from "../../inspector/RouterTiming"
import { RouterJournal } from "../../journal/Journal"
import { carryOperation } from "../../journal/OperationEnvelope"
import { freezeState } from "./Freeze"
import { ScreenNames } from "./ScreenNames"
import type { FailedNavigationState, ScreenData, State } from "./State"

/** A change worked out from the state it changes: what it says besides, and its patch
 * (None: no change). */
export type Changed<A> = readonly [said: A, patch: Option.Option<Partial<State>>]

export type ScreenPatch = Partial<State> & Pick<State, "screen">

/** The router's state and who draws it: the one SubscriptionRef it is kept in, and the
 * drawers called synchronously on each change. */
export const make = Effect.fnUntraced(function*(initialUrl: URL, prepared: Option.Option<Chain>) {
  // Called synchronously on each change: a renderer that draws inside the commit
  // must find the screen drawn when it returns, which a Stream's subscriber, a
  // fiber, cannot do.
  // A different fiber can win the race to draw this publication. Keep the
  // operation on the exact frozen state it produced, independent of the drawer.
  const publishState = Bool.match((yield* RouterJournal).enabled, {
    onTrue: () => (next: State, previous: State) => freezeState(carryOperation(next), previous),
    onFalse: () => freezeState,
  })
  /** Each drawer says whether it drew: a renderer's failure is a value, never thrown. */
  const drawers = new Map<(state: State) => Result.Result<void, unknown>, boolean>()
  const scope = yield* Scope.Scope
  /** Background work behind the screen on display: interrupted when another screen takes its place. */
  const screenFibers = yield* FiberSet.make<unknown, unknown>()
  /** Which navigation took the screen last: an earlier navigation never takes it after. */
  const shown = yield* Ref.make(0)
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
  const { loading, notFound, invalid } = yield* ScreenNames

  // The router's state: one SubscriptionRef, the only place it is kept.
  const ref = yield* SubscriptionRef.make(freezeState({
    // The screen a document starts on, before anything of it is loaded.
    screen: Option.match(Option.map(prepared, chain => chain.page), {
      onNone: () => notFound(initialUrl),
      onSome: (found) => Matching.valueTags(found, {
        Decoded: (found): ScreenData => loading(initialUrl, found, []),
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
    const heard: Iterable<readonly [(state: State) => Result.Result<void, unknown>, boolean]> = Bool.match(again, { onTrue: () => [], onFalse: () => drawers })
    const failures = Arr.fromIterable(Iterable.flatMap(heard, ([drawer, renders]) =>
      Option.toArray(Option.map(Result.getFailure(drawer(state)), (error) => ({ renders, error })))))
    return {
      render: Option.map(Arr.findFirst(failures, (failure) => failure.renders), (failure) => Cause.die(failure.error)),
      observers: failures.filter((failure) => !failure.renders).map((failure) => failure.error),
    }
  })

  /** Changes the state in one step, the change worked out from the state it
   * changes (None: no change), draws what it made, and gives what the change says
   * besides. Read and written apart, two changes at once could each write over the
   * other's. */
  const update = Effect.fnUntraced(function*<A>(change: (state: State) => readonly [A, Option.Option<State>], afterDraw: Option.Option<(result: A) => Effect.Effect<void>>) {
    // The change and the closing of the owner it retires are one step: an interruption
    // between them would leave that owner, and what runs in it, open for good.
    const [said, changed] = yield* Effect.uninterruptible(Effect.gen(function*() {
      const [said, changed, retired] = yield* SubscriptionRef.modifySome(ref, (state) => {
        const [said, next] = change(state)
        // Another screen: its own owner, in the same step that makes it the state.
        const retired = Option.map(
          Option.filter(next, (next) => next.screen.screenId !== state.screen.screenId),
          () => MutableRef.getAndSet(owner, screenOwner()),
        )
        return [[said, Option.isSome(next), retired] as const, Option.map(next, (publication) => publishState(publication, state))] as const
      })
      // What was run for the screen before ends with it, told at once (its interruption
      // is started here, not awaited); only its owner is closed. One updated in place
      // keeps it.
      yield* Effect.forEach(
        Option.toArray(retired),
        (retired) => Effect.forkIn(Scope.close(retired, Exit.void), scope, { startImmediately: true }),
        { discard: true },
      )
      return [said, changed] as const
    }))
    const drawn = yield* Bool.match(changed, { onTrue: () => drawNow, onFalse: () => Effect.succeed(nothingDrawn) })
    // A renderer failure does not roll back the published state: its resource
    // bindings must still start their deliveries before we propagate that failure.
    yield* Option.match(afterDraw, { onNone: () => Effect.void, onSome: (after) => after(said) })
    yield* Effect.forEach(drawn.observers, (error) => Effect.logError("Router observer failed", error), { discard: true })
    yield* Option.match(drawn.render, { onNone: () => Effect.void, onSome: (cause) => Effect.failCause(cause) })
    return said
  })
  const patchState = <A>(change: (state: State) => Changed<A>, afterDraw: Option.Option<(result: A) => Effect.Effect<void>>) =>
    update((state) => {
      const [said, patch] = change(state)
      return [said, Option.map(patch, (patch) => ({ ...state, ...patch }))]
    }, afterDraw)

  const modify = <A>(change: (state: State) => Changed<A>, afterDraw: (result: A) => Effect.Effect<void>) =>
    patchState(change, Option.some(afterDraw))

  const publishFailure = (patch: Partial<State> & Pick<FailedNavigationState, "linkFailure">) =>
    update<FailedNavigationState>((state) => {
      const publication = { ...state, ...patch }
      return [publication, Option.some(publication)]
    }, Option.none())

  const publishWith = (change: (state: State) => Option.Option<Partial<State>>) =>
    patchState<void>((state): Changed<void> => [undefined, change(state)], Option.none())
  // Inspect only changes that passed the publisher's ownership checks, while
  // the previous screen and its replacement are known in the same atomic step.
  const { screen: observer } = yield* RouterTiming.make
  const publishScreen = (navigation: NavigationId, reason: ScreenReason, change: (state: State) => Option.Option<ScreenPatch>) => {
    const apply = Option.match(observer, {
      onNone: () => change,
      onSome: (record) => (state: State) => Option.map(change(state), (patch) => {
        record(navigation, reason, state.screen, patch.screen)
        return patch
      }),
    })
    // This also gates late arrivals and failures from the previous screen.
    return publishWith((state) => Bool.match(Ref.getUnsafe(shown) === navigation, {
      onTrue: () => apply(state), onFalse: Option.none,
    }))
  }
  const publish = (patch: Partial<State>) => publishWith(() => Option.some(patch))
  return { drawers, forScreen, screenFibers, shown, ref, now, modify, publishWith, publishScreen, publish, publishFailure }
})

export type Screens = Effect.Success<ReturnType<typeof make>>

/** The router's state, as the pieces of its engine read and change it. One per router:
 * `Router.make` builds it, nothing outside the package provides it. */
export class ScreenState extends Context.Service<ScreenState, Screens>()("adeptus/router/ScreenState") {}

export const layer = (initialUrl: URL, prepared: Option.Option<Chain>) => Layer.effect(ScreenState, make(initialUrl, prepared))
