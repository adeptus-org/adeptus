import { Array as Arr, Boolean as Bool, Context, Effect, MutableRef, Option } from "effect"
import { constTrue } from "effect/Function"
import type { NavigationId } from "../../Ids"
import type { ViewUnavailable } from "../../errors"
import type { NavigationRequest } from "../../Navigation"
import { Renderer } from "../../Renderer"
import type { Cause as ShowCause, Target } from "../../Renderer"
import { JournalWriter, ModuleLoadedHook, RenderPhaseHook } from "../../journal/Writer"
import type { RenderPhase, ScreenReason } from "../../journal/Event"
import type { ScreenPatch } from "./Screens"
import { ScreenState } from "./Screens"
import * as Wiring from "../../effect/Wiring"

// What the renderer is asked: the views a screen needs, got ready before it is
// committed, and the screen itself, published as the renderer shows it.

/** What the renderer is asked, and the screen it draws. */
export interface Drawing {
  /** Gets ready what the renderer needs to draw a screen, before it is committed. */
  readonly prepare: (target: Target) => Effect.Effect<void, ViewUnavailable>
  /** Hands the next screen to the renderer, which publishes it as it shows it, only
   * while `owns` holds: says whether it was published. */
  readonly show: (
    cause: ShowCause,
    id: NavigationId,
    reason: ScreenReason,
    makePatch: () => ScreenPatch,
    owns: () => boolean,
  ) => Effect.Effect<boolean>
  /** Shows a navigation's screen, which has no precondition of its own. */
  readonly draw: (
    makePatch: () => ScreenPatch,
    request: NavigationRequest,
    id: NavigationId,
    reason: ScreenReason,
  ) => Effect.Effect<boolean>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now, publishScreen } = yield* ScreenState
  const renderer = yield* Renderer
  const journal = yield* JournalWriter
  const onModuleLoaded = (route: Target["routeIds"][number], millis: number) =>
    journal.write({ _tag: "ModuleLoaded", route, millis })
  const onRenderPhase = (phase: RenderPhase, label: string, millis: number) =>
    journal.write({ _tag: "RenderPhaseRecorded", phase, label, millis })

  /** What the renderer needs to draw a screen, got ready before it is committed. No
   * route (a page with no layouts), nothing to ask. */
  const prepare = (target: Target): Effect.Effect<void, ViewUnavailable> =>
    Bool.match(Arr.isReadonlyArrayNonEmpty(target.routeIds), {
      onTrue: () =>
        Effect.suspend(() => renderer.prepare(target)).pipe(
          Effect.provideService(ModuleLoadedHook, onModuleLoaded),
          Effect.withSpan(
            "Router.prepare",
            { attributes: { routeIds: target.routeIds.join(" "), state: target.state } },
            { captureStackTrace: false },
          ),
        ),
      onFalse: () => Effect.void,
    })

  /** Hands the next screen to the renderer, which shows it as it likes and publishes
   * it with `apply`. The patch is worked out again as it is published: a renderer
   * may publish later than it was asked, and what another navigation set meanwhile
   * (its pending) must stand. */
  const show = Effect.fn("Router.show", { captureStackTrace: false })(function* (
    cause: ShowCause,
    id: NavigationId,
    reason: ScreenReason,
    makePatch: () => ScreenPatch,
    owns: () => boolean,
  ) {
    const to = makePatch().screen
    // Set inside the state change the renderer publishes, which runs synchronously:
    // a cell, read once the renderer is done.
    const published = MutableRef.make(false)
    yield* renderer
      .show(
        { cause, from: now().screen, to },
        publishScreen(id, reason, (state) =>
          Option.map(
            Option.liftPredicate(state, () => !MutableRef.get(published) && owns()),
            () => {
              MutableRef.set(published, true)
              return makePatch()
            },
          ),
        ),
      )
      .pipe(Effect.provideService(RenderPhaseHook, onRenderPhase))
    return MutableRef.get(published)
  })

  /** A navigation has no further precondition. An arrival additionally
   * requires its own Loading screen to still be on display. */
  const draw = Effect.fn("Router.draw", { captureStackTrace: false })(function* (
    makePatch: () => ScreenPatch,
    request: NavigationRequest,
    id: NavigationId,
    reason: ScreenReason,
  ) {
    const cause: ShowCause = Bool.match(request.initial, {
      onTrue: () => "first" as const,
      onFalse: () => "navigation" as const,
    })
    return yield* show(cause, id, reason, makePatch, constTrue)
  })

  return ScreenDrawing.of({ prepare, show, draw })
})

/** What the renderer is asked, and the screen it draws. */
export class ScreenDrawing
  extends /*#__PURE__*/ Context.Service<ScreenDrawing, Drawing>()("adeptus/router/ScreenDrawing") {}

export const piece = /*#__PURE__*/ Wiring.piece(ScreenDrawing, make())

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
