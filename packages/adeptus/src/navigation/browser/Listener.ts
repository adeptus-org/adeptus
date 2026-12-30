import { Boolean as Bool, Context, Effect, Fiber, Layer, Option } from "effect"
import { synchronously } from "../../core/effect/synchronous"
import * as Attempts from "./Attempts"
import { isHoldable } from "./Attempts"
import type { Attempt, Held } from "./Attempts"
import type { CommitMode } from "./BrowserMode"
import * as CommitDrawing from "./CommitDrawing"
import { drawingOf } from "../DrawingNavigation"
import * as Emulated from "./Emulated"
import { asksForDocument, envelopeOf, linkKeyOf, sourceKey, sourceReplaces } from "./Envelope"
import type { Claims } from "./Envelope"
import { listening, listeningIn } from "./Handlers"
import * as Inputs from "./Inputs"
import { NavigationAttempt } from "../../core/Navigation"
import { passesBlockers } from "../Blockers"
import type { NavigationHandler, NavigationKind, NavigationRequest, RouterInfo } from "../../core/Navigation"
import * as Native from "./Native"
import * as Scroll from "./Scroll"
import { postedOf } from "./Submissions"
import { pressedLink } from "./Departures"
import type { Departures } from "./Departures"

// What the router hears of the browser's history: each `navigate` event, taken by the
// router to decide, held as the commit mode says, or left to the browser.

/** The listener's pieces, each from its layer: built when it starts listening, only here. */
const pieces = /*#__PURE__*/ Layer.mergeAll(Native.layer, Emulated.layer).pipe(
  /*#__PURE__*/ Layer.provideMerge(/*#__PURE__*/ Layer.mergeAll(Attempts.layer, CommitDrawing.layer)),
  /*#__PURE__*/ Layer.provideMerge(Scroll.layer),
  /*#__PURE__*/ Layer.provideMerge(Inputs.runnerLayer),
)

export const listen =
  (deps: {
    readonly navigation: typeof globalThis.navigation
    readonly window: Window
    readonly mode: CommitMode
    readonly claims: Claims
    /** Whether a blocker of the history refuses a navigation now. */
    readonly blocks: (attempt: NavigationAttempt) => boolean
    /** The navigations the page starts, which their navigate event asks the blockers about. */
    readonly departures: Departures
  }) =>
  (handler: NavigationHandler) =>
    Effect.gen(function* () {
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
          handler: handle(
            Effect.gen(function* () {
              // Committed by now: the entry is the destination, and WebKit gives its
              // state here but not on `event.destination` before the commit.
              const state = event.destination.getState() ?? navigation.currentEntry?.getState()
              const fiber = runner.start({ ...request, entryState: state })
              // The decision stops with the event; the screen, once decided, is drawn whole.
              runner.interruptOn(event.signal, fiber)
              yield* drawn(Option.some(yield* Fiber.join(fiber)), event, drawingOf(event))
            }),
          ),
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
        const kind = Bool.match(replaces, {
          onTrue: (): NavigationKind => "replace",
          onFalse: () => event.navigationType,
        })
        const holdable = Option.filter(Option.liftPredicate(kind, isHoldable), () => event.cancelable)
        const request: NavigationRequest = {
          url,
          kind,
          deferred: Option.isSome(holdable),
          formData: Option.fromNullOr(event.formData),
          info,
          key: Option.orElse(info.key, () => sourceKey(event)),
          source: event.sourceElement ?? null,
          entryState: event.destination.getState(),
          initial: false,
        }
        if (Option.isNone(holdable)) moved(event, request)
        else {
          // The browser's own navigation cannot change its kind: it is made again as a replace.
          const held = Bool.match(replaces, { onTrue: () => emulated.replayed, onFalse: () => hold[deps.mode] })
          held({ event, url, request, kind: holdable.value, info, resumed })
        }
      }

      /** Whether the router runs the form as an action, asked inside the browser's event:
       * a navigation is cancelled there, synchronously, or not at all. */
      const actsNow = (...form: Parameters<typeof handler.acts>) => synchronously(handler.acts(...form), () => false)

      const onNavigate = (event: NavigateEvent) => {
        deps.departures.settle()
        const url = new URL(event.destination.url)
        // The replay of a decision that was waiting: this event carries it on.
        const resumed = attempts.resumedBy(event.info)
        const fragment = event.hashChange && event.destination.sameDocument
        const interceptable = event.canIntercept && event.downloadRequest === null && !event.defaultPrevented
        // Not another app's address, nor a document a script asks for on purpose.
        const claimed = interceptable && handler.claims(url) && !asksForDocument(event)
        // A fragment of the same document is the browser's, its scroll too: the page stays.
        // Pressed, what was waiting goes on; Back or Forward to it leaves it behind, the
        // decision under way too (emulated, its event was cancelled: no navigation of the
        // browser's is under way for the traversal to stop).
        if (interceptable && fragment) {
          if (event.navigationType !== "traverse") return attempts.resumeWaiting()
          attempts.replaced()
          return void runner.cancel()
        }
        // A form the router runs as an action: the URL and the history stay as they are.
        const acted =
          claimed &&
          event.formData !== null &&
          event.cancelable &&
          actsNow(url, event.formData, sourceKey(event), event.sourceElement ?? null)
        if (acted) {
          attempts.resumeWaiting()
          return event.preventDefault()
        }
        // A navigation a blocker refuses never starts: the URL stays, and what was waiting
        // goes on. Only one the browser lets the page cancel, and never the router's own
        // second half of one already let through (a replay, a redirect, an emulated commit).
        const envelope = envelopeOf(event.info)
        const asked =
          event.cancelable &&
          !event.defaultPrevented &&
          event.downloadRequest === null &&
          !fragment &&
          Option.isNone(resumed) &&
          Option.isNone(envelope.commit) &&
          !passesBlockers(envelope.adeptus)
        if (
          asked &&
          deps.blocks(
            NavigationAttempt.cases.Navigate.make({
              url,
              kind: event.navigationType,
              document: !claimed,
            }),
          )
        ) {
          attempts.resumeWaiting()
          return event.preventDefault()
        }
        attempts.replaced()
        // Not the router's: left to the browser, and nothing of the router's goes on.
        if (!claimed) {
          if (Option.isSome(resumed)) attempts.discard(resumed.value)
          return void runner.cancel()
        }
        const commit = Option.filter(emulated.takeCommit(envelope), (commit) => commit.href === url.href)
        // Emulated: the second half of a navigation that is decided already.
        if (Option.isSome(commit)) {
          const { decided, drawing } = commit.value
          event.intercept({
            focusReset: "manual",
            scroll: "manual",
            handler: commitHandler(Option.some(decided), event, drawing),
          })
        } else taken(event, url, envelope.adeptus, resumed)
      }

      /** A form posted to a route with an action of its intent is no navigation: the
       * router claims it as it is submitted, before the browser starts the navigation that
       * would send it, so no navigation is started and then cancelled. Any other form, and
       * one posted with `form.submit()` (which fires no `submit`), is left to `navigate`. */
      const onSubmit = (event: SubmitEvent) => {
        const posted = Option.filter(postedOf(event, deps.window.document), ({ url }) => handler.claims(url))
        if (
          Option.isSome(posted) &&
          actsNow(posted.value.url, posted.value.formData, linkKeyOf(posted.value.source), posted.value.source)
        ) {
          return event.preventDefault()
        }
        if (Option.isSome(posted)) deps.departures.start(() => event.defaultPrevented)
      }

      /** A link pressed to an address the router decides: its navigate event asks the
       * blockers where it goes, so the document is not being left. */
      const onClick = (event: MouseEvent) => {
        if (Option.exists(pressedLink(event, deps.window.document), handler.claims))
          deps.departures.start(() => event.defaultPrevented)
      }

      yield* listening(navigation, "navigate", onNavigate)
      yield* listeningIn(deps.window, "submit", onSubmit)
      yield* listeningIn(deps.window, "click", onClick)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          attempts.clear()
          emulated.clear()
        }),
      )
    })
