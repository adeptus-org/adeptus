import { Boolean as Bool, Context, Effect, Fiber, Layer, Option } from "effect"
import * as Attempts from "./Attempts"
import { isHoldable } from "./Attempts"
import type { Attempt, Held } from "./Attempts"
import type { CommitMode } from "./BrowserMode"
import * as CommitDrawing from "./CommitDrawing"
import { drawingOf } from "../DrawingNavigation"
import * as Emulated from "./Emulated"
import { envelopeOf, sourceKey, sourceReplaces } from "./Envelope"
import type { Claims } from "./Envelope"
import { listening } from "./Handlers"
import * as Inputs from "./Inputs"
import type { NavigationHandler, NavigationKind, NavigationRequest, RouterInfo } from "../../core/Navigation"
import * as Native from "./Native"
import * as Scroll from "./Scroll"

// What the router hears of the browser's history: each `navigate` event, taken by the
// router to decide, held as the commit mode says, or left to the browser.

/** The listener's pieces, each from its layer: built when it starts listening, only here. */
const pieces = Layer.mergeAll(Native.layer, Emulated.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(Attempts.layer, CommitDrawing.layer)),
  Layer.provideMerge(Scroll.layer),
  Layer.provideMerge(Inputs.runnerLayer),
)

export const listen = (deps: {
  readonly navigation: typeof globalThis.navigation
  readonly window: Window
  readonly mode: CommitMode
  readonly claims: Claims
}) =>
(handler: NavigationHandler) =>
  Effect.gen(function*() {
    const { navigation } = deps
    const listener = yield* Layer.build(pieces.pipe(Layer.provideMerge(Inputs.layer({ ...deps, handler }))))
    const { runner, handle } = Context.get(listener, Inputs.HistoryRunner)
    const attempts = Context.get(listener, Attempts.HeldAttempts)
    const { keepPosition } = Context.get(listener, Scroll.ScrollPositions)
    const { drawn, commitHandler } = Context.get(listener, CommitDrawing.CommitDrawing)
    const emulated = Context.get(listener, Emulated.EmulatedCommits)
    const hold: { readonly [Mode in CommitMode]: (held: Held) => void } = {
      native: Context.get(listener, Native.NativeCommits).hold,
      emulated: emulated.replayed,
    }

    /** Back, Forward and reload: the URL is about to move, and cannot be held. The
     * handler holds the navigation open until the data is there, so the scroll
     * position is put back on the page as it will be, not on the one before it. */
    const moved = (event: NavigateEvent, request: NavigationRequest) => {
      keepPosition()
      event.intercept({
        focusReset: "manual",
        scroll: "manual",
        handler: handle(Effect.gen(function*() {
          // Committed by now: the entry is the destination, and WebKit gives its
          // state here but not on `event.destination` before the commit.
          const state = event.destination.getState() ?? navigation.currentEntry?.getState()
          const fiber = runner.start({ ...request, entryState: state })
          // The decision stops with the event; the screen, once decided, is drawn whole.
          runner.interruptOn(event.signal, fiber)
          yield* drawn(Option.some(yield* Fiber.join(fiber)), event, drawingOf(event))
        })),
      })
    }

    /** A navigation that is the router's to decide. */
    const taken = (event: NavigateEvent, url: URL, info: RouterInfo, resumed: Option.Option<Attempt>) => {
      const pushes = event.navigationType === "push" && event.cancelable
      // A form posted to the page it is on would push a second entry of the same
      // address, which the browser does for a POST: Back would then stay on the
      // page. It replaces its entry instead, as a link that asks to does.
      const resubmits = event.formData !== null && url.href === navigation.currentEntry?.url
      const replaces = pushes && (resubmits || sourceReplaces(event))
      const kind = Bool.match(replaces, { onTrue: (): NavigationKind => "replace", onFalse: () => event.navigationType })
      const holdable = Option.filter(Option.liftPredicate(kind, isHoldable), () => event.cancelable)
      const request: NavigationRequest = {
        url,
        kind,
        deferred: Option.isSome(holdable),
        formData: Option.fromNullOr(event.formData),
        info: {
          token: info.token,
          key: info.key,
          ...Option.match(Option.fromUndefinedOr(info.redirects), { onNone: () => ({}), onSome: (redirects) => ({ redirects }) }),
        },
        key: Option.orElse(Option.fromNullishOr(info.key), () => sourceKey(event)),
        source: event.sourceElement ?? null,
        entryState: event.destination.getState(),
      }
      Option.match(holdable, {
        onNone: () => moved(event, request),
        onSome: (kind) => {
          // The browser's own navigation cannot change its kind: it is made again as a replace.
          const held = Bool.match(replaces, { onTrue: () => emulated.replayed, onFalse: () => hold[deps.mode] })
          held({ event, url, request, kind, info, resumed })
        },
      })
    }

    const onNavigate = (event: NavigateEvent) => {
      const url = new URL(event.destination.url)
      // The replay of a decision that was waiting: this event carries it on.
      const resumed = attempts.resumedBy(event.info)
      const fragment = event.hashChange && event.navigationType !== "traverse" && event.destination.sameDocument
      const interceptable = event.canIntercept && event.downloadRequest === null && !event.defaultPrevented
      // A fragment of the same document is the browser's: what was waiting goes on.
      if (interceptable && fragment) return attempts.resumeWaiting()
      // A form the router runs as an action: the URL and the history stay as they are.
      const acted = interceptable && event.formData !== null && event.cancelable && handler.claims(url) &&
        handler.acts?.(url, event.formData, sourceKey(event), event.sourceElement ?? null) === true
      if (acted) {
        attempts.resumeWaiting()
        return event.preventDefault()
      }
      attempts.replaced()
      // Not the router's: left to the browser, and nothing of the router's goes on.
      if (!interceptable || !handler.claims(url)) {
        for (const attempt of Option.toArray(resumed)) attempts.discard(attempt)
        return void runner.cancel()
      }
      const envelope = envelopeOf(event.info)
      Option.match(Option.filter(emulated.takeCommit(envelope), (commit) => commit.href === url.href), {
        // Emulated: the second half of a navigation that is decided already.
        onSome: ({ decided, drawing }) =>
          event.intercept({ focusReset: "manual", scroll: "manual", handler: commitHandler(Option.some(decided), event, drawing) }),
        onNone: () => taken(event, url, envelope.effectRouter, resumed),
      })
    }

    yield* listening(navigation, "navigate", onNavigate)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      attempts.clear()
      emulated.clear()
    }))
  })
