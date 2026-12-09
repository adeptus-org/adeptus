import { Boolean as Bool, Effect, Fiber, Option } from "effect"
import * as Attempts from "./Attempts"
import { isHoldable } from "./Attempts"
import type { Attempt, Held } from "./Attempts"
import type { CommitMode } from "./BrowserMode"
import { DrawingNavigation, drawingOf } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
import * as Emulated from "./Emulated"
import { envelopeOf, sourceKey } from "./Envelope"
import type { Claims } from "./Envelope"
import { handlerOf, listening } from "./Handlers"
import { isCommit } from "../Navigation"
import type { Decision, NavigationHandler, NavigationKind, NavigationRequest, RouterInfo } from "../Navigation"
import * as Native from "./Native"
import { makeRunner } from "../Runner"
import { positionsFor } from "./Scroll"

// What the router hears of the browser's history: each `navigate` event, taken by the
// router to decide, held as the commit mode says, or left to the browser.

export const listen = (deps: {
  readonly navigation: typeof globalThis.navigation
  readonly window: Window
  readonly mode: CommitMode
  readonly claims: Claims
}) =>
(handler: NavigationHandler) =>
  Effect.gen(function*() {
    const { navigation, claims } = deps
    const runner = yield* makeRunner(handler)
    const handle = handlerOf(runner.fork)
    const attempts = yield* Attempts.make({ runner, navigation, claims })
    const { keepPosition, scrolled } = yield* positionsFor(navigation, deps.window)

    /** Draws what was decided, with the drawing of the event that started it, then
     * puts the scroll back. Not tied to the event's signal: a screen being drawn is
     * drawn whole. */
    const drawn = (decided: Option.Option<Decision>, event: NavigateEvent, drawing: Drawing): Effect.Effect<void> =>
      Option.match(Option.filter(decided, isCommit), {
        onNone: () => scrolled(event),
        onSome: (commit) => Effect.andThen(Effect.provideService(commit.render, DrawingNavigation, Option.some(drawing)), Bool.match(commit.inPlace, {
          // The same screen, updated: the page stays where the reader left it.
          onTrue: () => Effect.void,
          onFalse: () => scrolled(event),
        })),
      })
    const commitHandler = (decided: Option.Option<Decision>, event: NavigateEvent, drawing: Drawing) =>
      handle(drawn(decided, event, drawing))

    const emulated = Emulated.make({ runner, navigation, claims, keepPosition })
    const hold: { readonly [Mode in CommitMode]: (held: Held) => void } = {
      native: Native.make({ runner, handle, claims, attempts, keepPosition, commitHandler }),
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
      // A form posted to the page it is on would push a second entry of the same
      // address, which the browser does for a POST: Back would then stay on the
      // page. It replaces its entry instead.
      const resubmits = event.formData !== null && event.navigationType === "push" &&
        event.cancelable && url.href === navigation.currentEntry?.url
      const kind = Bool.match(resubmits, { onTrue: (): NavigationKind => "replace", onFalse: () => event.navigationType })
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
          const held = Bool.match(resubmits, { onTrue: () => emulated.replayed, onFalse: () => hold[deps.mode] })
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
