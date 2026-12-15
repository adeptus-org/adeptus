import { Context, Effect, Exit, Fiber, FiberHandle, Layer, MutableRef, Option } from "effect"
import type { Drawing } from "../DrawingNavigation"
import { quiet, wrapInfo } from "./Envelope"
import { abandoned } from "../../core/Navigation"
import type { Decision, NavigationKind, NavigationRequest, RouterInfo } from "../../core/Navigation"
import { HistoryRunner, ListenerInputs } from "./Inputs"

// The decision a held navigation is waiting for, and who owns it: the event that
// started it, or, once a navigation that is not the router's to decide (a fragment, an
// action) interrupted that event, the replay that carries it on.

/** What can be held before the URL moves: a push or a replace. Back, Forward and
 * reload have moved it already. */
export type Holdable = "push" | "replace"
export const isHoldable = (kind: NavigationKind): kind is Holdable => kind === "push" || kind === "replace"

/** A decision under way for a held navigation. */
export interface Attempt {
  readonly request: NavigationRequest
  readonly kind: Holdable
  readonly fiber: Fiber.Fiber<Decision>
  /** The drawing of the event that started it, which a replay carries on. */
  readonly drawing: Drawing
}

/** A navigation the router holds before the URL moves, as its event gave it. */
export interface Held {
  readonly event: NavigateEvent
  readonly url: URL
  readonly request: NavigationRequest
  readonly kind: Holdable
  readonly info: RouterInfo
  /** The decision it carries on, if it is the replay of one that was waiting. */
  readonly resumed: Option.Option<Attempt>
}

// Ownership of the same decision moves from the interrupted event to the replay. Its
// original form, source, guard and loader stay together.
export interface Waiting {
  readonly attempt: Attempt
  readonly detach: () => void
}
interface Replay {
  readonly attempt: Attempt
  readonly envelope: object
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { navigation, claims } = yield* ListenerInputs
  const { runner } = yield* HistoryRunner
  const waiting = MutableRef.make(Option.none<Waiting>())
  const replay = MutableRef.make(Option.none<Replay>())
  const resumeHandle = yield* FiberHandle.make<void, never>()
  const resumeLater = yield* FiberHandle.runtime(resumeHandle)<never>()

  /** Stops an attempt, and tells what it decided that it was abandoned. */
  const discard = (attempt: Attempt) =>
    runner.fork(
      Effect.gen(function* () {
        yield* Fiber.interrupt(attempt.fiber)
        const exit = yield* Fiber.await(attempt.fiber)
        yield* Exit.match(exit, { onFailure: () => Effect.void, onSuccess: abandoned })
      }),
    )

  /** Makes again the navigation whose decision is waiting, which a navigation that is
   * not the router's to decide (a fragment, an action) interrupted. */
  const resumeWaiting = () => {
    const held = MutableRef.get(waiting)
    if (Option.isNone(held)) return
    const { attempt, detach } = held.value
    detach()
    const { request, kind } = attempt
    const envelope = wrapInfo(request.info)
    MutableRef.set(replay, Option.some({ attempt, envelope }))
    const stillReplaying = () => Option.exists(MutableRef.get(replay), (one) => one.envelope === envelope)
    resumeLater(
      Effect.asVoid(
        Effect.andThen(
          Effect.yieldNow,
          Effect.when(
            Effect.sync(() => {
              const result = navigation.navigate(request.url.href, {
                history: kind,
                state: request.entryState,
                info: envelope,
              })
              result.committed?.catch(
                claims.unlessClaimed(envelope, () => {
                  MutableRef.update(
                    replay,
                    Option.filter((one) => one.envelope !== envelope),
                  )
                  discard(attempt)
                }),
              )
              quiet(result)
            }),
            Effect.sync(stillReplaying),
          ),
        ),
      ),
    )
  }

  /** Makes an attempt the one waiting, until it is detached. */
  const owning = (attempt: Attempt, signal: AbortSignal): Waiting => {
    const owns = () => Option.exists(MutableRef.get(waiting), (one) => one === own)
    // The abort precedes the replacing navigate event. Allow that event
    // to take ownership if it is a local fragment or an intercepted action.
    const abort = () =>
      runner.fork(
        Effect.andThen(
          Effect.yieldNow,
          Effect.when(
            Effect.sync(() => {
              own.detach()
              discard(attempt)
            }),
            Effect.sync(owns),
          ),
        ),
      )
    const own: Waiting = {
      attempt,
      detach: () => {
        MutableRef.update(
          waiting,
          Option.filter((one) => one !== own),
        )
        signal.removeEventListener("abort", abort)
      },
    }
    MutableRef.set(waiting, Option.some(own))
    signal.addEventListener("abort", abort, { once: true })
    return own
  }

  /** The decision an event's info carries on, if it is the replay of one: taken. */
  const resumedBy = (info: unknown): Option.Option<Attempt> => {
    const resumed = Option.map(
      Option.filter(MutableRef.get(replay), (one) => one.envelope === info),
      (one) => one.attempt,
    )
    MutableRef.update(
      replay,
      Option.filter((one) => one.envelope !== info),
    )
    return resumed
  }

  /** Any other navigation replaces what was waiting, and its replay. */
  const replaced = () => {
    const previous = MutableRef.get(waiting)
    if (Option.isSome(previous)) {
      previous.value.detach()
      discard(previous.value.attempt)
    }
    const stale = MutableRef.getAndSet(replay, Option.none())
    if (Option.isSome(stale)) discard(stale.value.attempt)
  }

  /** Lets go of everything, as the listener stops. */
  const clear = () => {
    const one = MutableRef.get(waiting)
    if (Option.isSome(one)) one.value.detach()
    MutableRef.set(replay, Option.none())
  }

  return { discard, resumeWaiting, owning, resumedBy, replaced, clear }
})

export type Attempts = Effect.Success<ReturnType<typeof make>>

/** The decisions the router started and still waits for, and their replays. */
export class HeldAttempts
  extends /*#__PURE__*/ Context.Service<HeldAttempts, Attempts>()("adeptus/navigation/browser/HeldAttempts") {}

export const layer = /*#__PURE__*/ Layer.effect(HeldAttempts, make())
