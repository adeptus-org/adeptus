import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Stream,
  Iterable,
  Match as Matching,
  MutableRef,
  Option,
  Result,
  Scope,
  SubscriptionRef,
} from "effect"
import type { NavigationId, ScreenId } from "../../Ids"
import type { ScreenReason } from "../../journal/Event"
import * as RouterTiming from "../../inspector/RouterTiming"
import { RouterJournal } from "../../journal/Journal"
import { carryOperation } from "../../journal/OperationEnvelope"
import { FailedRedraw, replaceUndrawn } from "../Background"
import { freezeState } from "./Freeze"
import { ScreenNames } from "./ScreenNames"
import type { FailedNavigationState, FoundChain, ScreenData, State } from "./State"
import * as Wiring from "../../effect/Wiring"

/** A change worked out from the state it changes: what it says besides, and its patch
 * (None: no change). */
export type Changed<A> = readonly [said: A, patch: Option.Option<Partial<State>>]

export type ScreenPatch = Partial<State> & Pick<State, "screen">

/** The owner of a screen's work, and the screen it is for. */
interface ScreenOwner {
  readonly screenId: ScreenId
  readonly scope: Scope.Closeable
}

/** Draws a state as it is published, in the same synchronous step, and says whether it
 * drew: a renderer's failure is a value, never thrown. */
export type Drawer = (state: State) => Result.Result<void, unknown>

/** Puts a failure in the place of a screen that could not be drawn again. */
type ReplaceUndrawn = (screenId: ScreenId, cause: Cause.Cause<never>) => Effect.Effect<void>

/** The router's state, as the pieces of its engine read and change it: one value, kept
 * in one place, and changed only through these operations. */
export interface Screens {
  /** The state as it is now, read synchronously. */
  readonly now: () => State
  /** The state as it is now. */
  readonly state: Effect.Effect<State>
  /** Each state as it is published. */
  readonly changes: Stream.Stream<State>
  /** Calls `draw` with each state as it is published, in the same step, until the
   * returned function is called. `renders`: the app's renderer, whose failure fails
   * the change (`FailedRedraw` on its cause); an observer's is only logged. */
  readonly subscribeDrawer: (draw: Drawer, renders: boolean) => () => void
  /** Says how the failure of a screen that could not be drawn is drawn in its place. */
  readonly replaceUndrawnWith: (replace: ReplaceUndrawn) => Effect.Effect<void>
  /** A part of this screen that is drawn by itself threw: draws the failure, if the
   * screen is still the one on display. */
  readonly redrawFailed: (error: unknown, screenId: ScreenId) => Effect.Effect<void>
  /** Runs the effect for the screen on display, until that screen's id ends (`router.forScreen`). */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
  /** Runs background work behind the screen on display: interrupted when another
   * screen takes its place. Nobody waits for it: a drawing of its that fails is drawn
   * as the screen's failure. */
  readonly behindScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
  /** Interrupts the background work behind the screen on display. */
  readonly endScreenWork: Effect.Effect<void>
  /** Tells that work to end without waiting for it, for one of its own that failed: the
   * fiber that asks goes on. */
  readonly dismissScreenWork: Effect.Effect<void>
  /** The navigation that took the screen last. */
  readonly lastShown: Effect.Effect<number>
  /** Lets this navigation take the screen, unless a newer one took it already: says
   * whether one did. */
  readonly claimScreen: (navigation: NavigationId) => Effect.Effect<boolean>
  /** Changes the state in one step, the change worked out from the state it changes,
   * and runs `afterDraw` with what the change says once it is drawn. */
  readonly modify: <A>(
    change: (state: State) => Changed<A>,
    afterDraw: (result: A) => Effect.Effect<void>,
  ) => Effect.Effect<A>
  /** Publishes the patch a change works out from the state it changes, if any. */
  readonly publishWith: (change: (state: State) => Option.Option<Partial<State>>) => Effect.Effect<void>
  /** Publishes a navigation's screen, only while that navigation is the one that took
   * the screen last. */
  readonly publishScreen: (
    navigation: NavigationId,
    reason: ScreenReason,
    change: (state: State) => Option.Option<ScreenPatch>,
  ) => Effect.Effect<void>
  readonly publish: (patch: Partial<State>) => Effect.Effect<void>
  /** Publishes a navigation's failure at its origin, and gives the exact state it published. */
  readonly publishFailure: (
    patch: Partial<State> & Pick<FailedNavigationState, "linkFailure">,
  ) => Effect.Effect<FailedNavigationState>
}
/** Who draws the router's state, and what it was drawn with, in one record. */
interface Drawing {
  /** Each drawer, and whether it is the app's renderer. Replaced whole, never changed
   * in place: a drawing reads it again after each drawer it calls. */
  readonly drawers: ReadonlyMap<Drawer, boolean>
  /** The state the drawers were last called with: a state is drawn once. */
  readonly drawn: Option.Option<State>
  /** Which navigation took the screen last: an earlier navigation never takes it after. */
  readonly shown: number
}

/** The router's state and who draws it: the one SubscriptionRef it is kept in, and the
 * drawers called synchronously on each change. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  initialUrl: URL,
  prepared: Option.Option<FoundChain>,
): Effect.fn.Return<Screens, never, Scope.Scope | ScreenNames> {
  // Called synchronously on each change: a renderer that draws inside the commit
  // must find the screen drawn when it returns, which a Stream's subscriber, a
  // fiber, cannot do.
  // A different fiber can win the race to draw this publication. Keep the
  // operation on the exact frozen state it produced, independent of the drawer.
  const publishState = Bool.match((yield* RouterJournal).enabled, {
    onTrue: () => (next: State, previous: State) => freezeState(carryOperation(next), previous),
    onFalse: () => freezeState,
  })
  /** Who draws the state and what it was drawn with: one record, read and replaced
   * whole, synchronously, as a drawing and a commit need it. */
  const drawing = MutableRef.make<Drawing>({ drawers: new Map(), drawn: Option.none(), shown: 0 })
  const scope = yield* Scope.Scope
  /** Background work behind the screen on display: interrupted when another screen takes its place. */
  const screenFibers = yield* FiberSet.make<unknown, unknown>()
  const { loading, notFound, invalid } = yield* ScreenNames

  // The router's state: one SubscriptionRef, the only place it is kept.
  const ref = yield* SubscriptionRef.make(
    freezeState({
      // The screen a document starts on, before anything of it is loaded.
      screen: Option.match(
        Option.map(prepared, (chain) => chain.page),
        {
          onNone: () => notFound(initialUrl),
          onSome: (found) =>
            Matching.valueTags(found, {
              Decoded: (found): ScreenData => loading(initialUrl, found, []),
              Invalid: (found) => invalid(initialUrl, found),
            }),
        },
      ),
      pending: null,
      linkFailure: null,
      origin: null,
      actions: {},
      runs: [],
      source: "network",
    }),
  )
  const now = () => SubscriptionRef.getUnsafe(ref)

  /** What owns the app's work for the screen on display (`router.forScreen`): it lives
   * as long as that screen's id, through any update in place. It follows from the
   * state, never changed inside a change of it: whoever asks for the owner of the
   * screen on display (a change just made, or work started as soon as another screen
   * is heard of) gets the one of that screen's id, made then if it has none yet, and
   * the one before is retired. Its work ends all at once: one piece that takes its
   * time to end holds back none of the rest. */
  const owner = MutableRef.make<ScreenOwner>({ screenId: now().screen.screenId, scope: Scope.makeUnsafe("parallel") })
  yield* Effect.addFinalizer(() => Effect.suspend(() => Scope.close(MutableRef.get(owner).scope, Exit.void)))
  /** The owner of the screen on display, and the one it retired, if it took its place now. */
  const ownerOfShown = (): readonly [Scope.Closeable, Option.Option<Scope.Closeable>] => {
    const screenId = now().screen.screenId
    const held = MutableRef.get(owner)
    if (held.screenId === screenId) return [held.scope, Option.none()]
    const next: ScreenOwner = { screenId, scope: Scope.makeUnsafe("parallel") }
    MutableRef.set(owner, next)
    return [next.scope, Option.some(held.scope)]
  }
  /** What was run for the screen before ends with it, told at once (its interruption
   * is started here, not awaited); only its owner is closed. */
  const retire = (retired: Option.Option<Scope.Closeable>) =>
    Option.match(retired, {
      onNone: () => Effect.void,
      onSome: (retired) =>
        Effect.asVoid(Effect.forkIn(Scope.close(retired, Exit.void), scope, { startImmediately: true })),
    })
  /** Runs the effect for the screen on display, until that screen ends. */
  const forScreen = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.suspend(() => {
      const [current, retired] = ownerOfShown()
      return Effect.andThen(retire(retired), Effect.forkIn(effect, current))
    })
  const replacing = MutableRef.make<ReplaceUndrawn>((_, cause) =>
    Effect.logError("A part of the screen could not be drawn again", cause),
  )
  // Whole once it began: it ends the very screen its caller may live with.
  const replace: ReplaceUndrawn = (screenId, cause) =>
    Effect.uninterruptible(Effect.suspend(() => MutableRef.get(replacing)(screenId, cause)))
  const undrawn = (screenId: ScreenId, error: unknown) => {
    const cause = Cause.die(error)
    // Once, whoever takes it: a delivery and the reader that waits for it get the same cause.
    const taken = MutableRef.make(false)
    const once = Effect.suspend(() => (MutableRef.getAndSet(taken, true) ? Effect.void : replace(screenId, cause)))
    return Cause.annotate(cause, Context.make(FailedRedraw, once), { overwrite: true })
  }
  /** What failed as a state was drawn: the renderer's own drawing (the first of
   * them), and what observers of the state threw. */
  interface Drawn {
    readonly render: Option.Option<Cause.Cause<never>>
    readonly observers: ReadonlyArray<unknown>
  }
  const nothingDrawn: Drawn = { render: Option.none(), observers: [] }
  /** The next drawer of the record to call with a state, besides those called: the
   * record is read again after each, so one a drawer adds is heard in this very
   * drawing, and one it removes before its turn is not. */
  const nextDrawer = (called: ReadonlySet<Drawer>): Option.Option<readonly [Drawer, boolean]> =>
    Iterable.findFirst(MutableRef.get(drawing).drawers, ([drawer]) => !called.has(drawer))
  /** Calls every drawer with the state as it is now, in one synchronous step, and
   * says what failed. A fiber may yield between its change and its drawing, and
   * another change be made and drawn meanwhile: drawn from the state there is, never
   * from the one it made, an older screen is never drawn over a newer one. */
  const drawNow = Effect.sync((): Drawn => {
    const state = now()
    const before = MutableRef.get(drawing)
    // A state is drawn once.
    if (Option.exists(before.drawn, (last) => last === state)) return nothingDrawn
    MutableRef.set(drawing, { ...before, drawn: Option.some(state) })
    const called = new Set<Drawer>()
    const failures: Array<{ readonly renders: boolean; readonly error: unknown }> = []
    for (let next = nextDrawer(called); Option.isSome(next); next = nextDrawer(called)) {
      const [drawer, renders] = next.value
      called.add(drawer)
      const error = Result.getFailure(drawer(state))
      if (Option.isSome(error)) failures.push({ renders, error: error.value })
    }
    return {
      render: Option.map(
        Arr.findFirst(failures, (failure) => failure.renders),
        (failure) => undrawn(state.screen.screenId, failure.error),
      ),
      observers: failures.filter((failure) => !failure.renders).map((failure) => failure.error),
    }
  })
  /** The record with a drawer added or taken out: a map of its own, so a drawing under
   * way reads it anew rather than through a change made beside it. */
  const withDrawers = (change: (drawers: Map<Drawer, boolean>) => void) => {
    const before = MutableRef.get(drawing)
    const drawers = new Map(before.drawers)
    change(drawers)
    MutableRef.set(drawing, { ...before, drawers })
  }

  /** Changes the state in one step, the change worked out from the state it
   * changes (None: no change), draws what it made, and gives what the change says
   * besides. Read and written apart, two changes at once could each write over the
   * other's. */
  const update = Effect.fnUntraced(function* <A>(
    change: (state: State) => readonly [A, Option.Option<State>],
    afterDraw: Option.Option<(result: A) => Effect.Effect<void>>,
  ) {
    // The change itself is pure: what it makes is the state, and nothing else. The
    // owner it retires (another screen's id) is closed right after, in the same
    // uninterruptible step: an interruption between them would leave that owner, and
    // what runs in it, open for good. One updated in place keeps it.
    const [said, changed] = yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const [said, changed] = yield* SubscriptionRef.modifySome(ref, (state) => {
          const [said, next] = change(state)
          return [
            [said, Option.isSome(next)] as const,
            Option.map(next, (publication) => publishState(publication, state)),
          ] as const
        })
        yield* retire(ownerOfShown()[1])
        return [said, changed] as const
      }),
    )
    const drawn = yield* Bool.match(changed, { onTrue: () => drawNow, onFalse: () => Effect.succeed(nothingDrawn) })
    // A renderer failure does not roll back the published state: its resource
    // bindings must still start their deliveries before we propagate that failure.
    yield* Option.match(afterDraw, { onNone: () => Effect.void, onSome: (after) => after(said) })
    yield* Effect.forEach(drawn.observers, (error) => Effect.logError("Router observer failed", error), {
      discard: true,
    })
    yield* Option.match(drawn.render, { onNone: () => Effect.void, onSome: (cause) => Effect.failCause(cause) })
    return said
  })
  const patchState = <A>(
    change: (state: State) => Changed<A>,
    afterDraw: Option.Option<(result: A) => Effect.Effect<void>>,
  ) =>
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
  const publishScreen = (
    navigation: NavigationId,
    reason: ScreenReason,
    change: (state: State) => Option.Option<ScreenPatch>,
  ) => {
    const apply = Option.match(observer, {
      onNone: () => change,
      onSome: (record) => (state: State) =>
        Option.map(change(state), (patch) => {
          record(navigation, reason, state.screen, patch.screen)
          return patch
        }),
    })
    // This also gates late arrivals and failures from the previous screen.
    return publishWith((state) =>
      Bool.match(MutableRef.get(drawing).shown === navigation, {
        onTrue: () => apply(state),
        onFalse: Option.none,
      }),
    )
  }
  const publish = (patch: Partial<State>) => publishWith(() => Option.some(patch))
  return {
    now,
    state: SubscriptionRef.get(ref),
    changes: SubscriptionRef.changes(ref),
    subscribeDrawer: (draw, renders) => {
      withDrawers((drawers) => drawers.set(draw, renders))
      return () => withDrawers((drawers) => drawers.delete(draw))
    },
    replaceUndrawnWith: (replace) => Effect.sync(() => MutableRef.set(replacing, replace)),
    redrawFailed: (error, screenId) => replace(screenId, Cause.die(error)),
    forScreen,
    behindScreen: (effect) => FiberSet.run(screenFibers, Effect.tapCause(effect, replaceUndrawn)),
    endScreenWork: FiberSet.clear(screenFibers),
    dismissScreenWork: Effect.withFiberSucceed((asking) => {
      for (const fiber of screenFibers) if (fiber !== asking) fiber.interruptUnsafe()
    }),
    lastShown: Effect.sync(() => MutableRef.get(drawing).shown),
    claimScreen: (navigation) =>
      Effect.sync(() => {
        const before = MutableRef.get(drawing)
        MutableRef.set(drawing, { ...before, shown: Math.max(before.shown, navigation) })
        return navigation < before.shown
      }),
    modify,
    publishWith,
    publishScreen,
    publish,
    publishFailure,
  }
})

/** The router's state, as the pieces of its engine read and change it. One per router:
 * `Router.make` builds it, nothing outside the package provides it. */
export class ScreenState extends /*#__PURE__*/ Context.Service<ScreenState, Screens>()("adeptus/router/ScreenState") {}

export const piece = (initialUrl: URL, prepared: Option.Option<FoundChain>) =>
  Wiring.piece(ScreenState, make(initialUrl, prepared))

/** The piece made alone, as a Layer. */
export const layer = (initialUrl: URL, prepared: Option.Option<FoundChain>) => Wiring.layer(piece(initialUrl, prepared))
