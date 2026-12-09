import { Array as Arr, Boolean as Bool, Cause, Context, Effect, Exit, Fiber, FiberHandle, Layer, Match, MutableRef, Option, Predicate, Schema } from "effect"
import { abandoned, isCommit, Navigation, NavigationCancelled, RouterInfo } from "./Navigation"
import type { Commit, Decision, NavigationHandler, NavigationKind, NavigationRequest } from "./Navigation"
import { makeRunner } from "./Runner"

/**
 * The history of the browser, its Navigation API. How a navigation is held until its
 * data is ready, before the URL moves:
 *
 * - `native`: the browser's own deferred commit, `intercept({ precommitHandler })`
 *   (Chromium 141+). The address bar, the tab's spinner and the stop button are the
 *   browser's for as long as the load takes.
 * - `emulated`: for a browser with the Navigation API and no precommit handler
 *   (Safari 26.2). The `navigate` event is cancelled with `preventDefault()`, the data
 *   is loaded with the URL still where it was, and then the same navigation is made
 *   again, marked in `info`, and intercepted to commit at once.
 */
export const CommitMode = Schema.Literals(["native", "emulated"])
export type CommitMode = typeof CommitMode.Type

/** The browser has no Navigation API. Every engine has shipped it (Safari in 26.2). */
export class NavigationUnsupported extends Schema.TaggedError<NavigationUnsupported>()("NavigationUnsupported", {}) {
  override get message() {
    return "Este navegador no tiene la Navigation API."
  }
}

/** How the browser's history commits its navigations, as `layerBrowser` chose. */
export class BrowserNavigation extends Context.Service<BrowserNavigation, {
  readonly mode: CommitMode
}>()("effect-router/BrowserNavigation") {}

/** The navigation a screen is drawn for, as a renderer of the web reads it: what
 * started it (the link, or the form's submitter) and whether the browser drew a
 * transition for it already (a swipe back). The browser's history provides it to
 * the drawing of each screen it commits; elsewhere (a screen drawn by nobody's
 * navigation, a history in memory) there is none. */
export interface Drawing {
  readonly source: Element | null
  readonly drawnByBrowser: boolean
}
export const DrawingNavigation = Context.Reference<Option.Option<Drawing>>("effect-router/DrawingNavigation", {
  defaultValue: () => Option.none(),
})

/** What the event that started a navigation says of its drawing. */
const drawingOf = (event: NavigateEvent): Drawing => ({
  source: event.sourceElement ?? null,
  drawnByBrowser: event.hasUAVisualTransition,
})

/** What goes in `navigation.navigate(url, { info })`: the router's own, and the
 * emulation's marker. Read back from a `navigate` event, where any code may have put
 * anything, it is decoded. */
const InfoEnvelope = Schema.Struct({
  effectRouter: RouterInfo,
  /** Emulated mode: the second half of a navigation whose data is already loaded. */
  commit: Schema.optional(Schema.String),
})
type InfoEnvelope = typeof InfoEnvelope.Type

/** The scroll position of an entry. */
const Position = Schema.Struct({ left: Schema.Number, top: Schema.Number })
type Position = typeof Position.Type

// The bridge to the browser's handlers -----------------------------------------

/** A signal that never aborts: what a handler nobody stops is tied to. */
const unaborted = new AbortController().signal

const cancelled = () => new DOMException("The navigation was cancelled", "AbortError")

/** What a handler's Promise rejects with: an `AbortError` for a navigation that was
 * cancelled or interrupted, or the defect itself. */
const rejection = (cause: Cause.Cause<NavigationCancelled>): unknown =>
  Bool.match(Cause.hasInterruptsOnly(cause) || Cause.hasFails(cause), {
    onTrue: cancelled,
    onFalse: () => Cause.squash(cause),
  })

/**
 * The one place an Effect becomes the Promise the Navigation API asks a handler
 * (`precommitHandler`, `handler`) for. The Effect runs in a fiber of the router's
 * scope, tied to the event's `signal`: aborted (the user pressed Stop, another
 * navigation started), the fiber is interrupted; aborted already, the Effect never
 * starts. Its success lets the navigation go on. Its expected failure
 * (`NavigationCancelled`), or its interruption, rejects with an `AbortError`: how a
 * handler tells the browser to cancel. A defect rejects with the defect itself, so
 * the browser reports it as it is. Nothing else in the router rejects to speak to
 * the browser.
 */
export const handlerOf = (fork: <A, E>(effect: Effect.Effect<A, E>, options?: Effect.RunOptions) => Fiber.Fiber<A, E>) =>
(effect: Effect.Effect<void, NavigationCancelled>, signal: AbortSignal = unaborted) =>
(): Promise<void> =>
  Bool.match(signal.aborted, {
    onTrue: () => Promise.reject(cancelled()),
    onFalse: () =>
      Effect.runPromise(Fiber.await(fork(effect, { signal }))).then(Exit.match({
        onSuccess: () => undefined,
        onFailure: (cause) => Promise.reject(rejection(cause)),
      })),
  })

/** A DOM event listener for as long as the scope lasts. */
const listening = <K extends keyof NavigationEventMap>(
  target: typeof globalThis.navigation,
  type: K,
  listener: (event: NavigationEventMap[K]) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener(type, listener)),
    () => Effect.sync(() => target.removeEventListener(type, listener)),
  )

// The browser ---------------------------------------------------------------

/** What a `navigate` event's info says, when it is the router's. */
const envelopeOf = (info: unknown): InfoEnvelope =>
  Option.getOrElse(Schema.decodeUnknownOption(InfoEnvelope)(info), (): InfoEnvelope => ({ effectRouter: {} }))

/** The router tells how a navigation went by its own means; the browser's promises
 * reject whenever one is cancelled or replaced, which is expected here. */
const quiet = (result: NavigationResult) => {
  result.committed?.catch(() => undefined)
  result.finished?.catch(() => undefined)
}

const wrapInfo = (info: RouterInfo, commit?: string): InfoEnvelope =>
  Option.match(Option.fromUndefinedOr(commit), {
    onNone: () => ({ effectRouter: info }),
    onSome: (commit) => ({ effectRouter: info, commit }),
  })

/** `data-router-link` of the element that started a navigation, of whatever document. */
const sourceKey = (event: NavigateEvent): Option.Option<string> =>
  Option.fromNullishOr(event.sourceElement?.getAttribute("data-router-link"))

/** The page's own window, where there is one: none on a server. */
const windowHere = (): Option.Option<Window> => Option.fromNullishOr<Window>(globalThis.window)

/** Whether the browser of a window (the page's own by default) commits navigations
 * natively, with `NavigationPrecommitController`. */
export const hasNativePrecommit = (of?: Window): boolean =>
  Option.exists(Option.orElse(Option.fromNullishOr(of), windowHere), (own) => "NavigationPrecommitController" in own)

/** The history of a window's document, where the browser has the Navigation API and
 * the document an entry in it. */
const historyOf = (own: Window): Option.Option<typeof globalThis.navigation> =>
  Option.filter(Option.fromNullishOr(own.navigation), (navigation) => navigation.currentEntry !== null)

/** What can be held before the URL moves: a push or a replace. Back, Forward and
 * reload have moved it already. */
type Holdable = "push" | "replace"
const isHoldable = (kind: NavigationKind): kind is Holdable => kind === "push" || kind === "replace"

const makeBrowser = (preferred: CommitMode | undefined, of: Option.Option<Window>) =>
  Effect.gen(function*() {
    // The window whose history it is: the one given, else the page's own.
    const window = yield* Effect.fromOption(Option.orElse(of, windowHere), () => new NavigationUnsupported())
    const navigation = yield* Effect.fromOption(historyOf(window), () => new NavigationUnsupported())
    // Native where the browser has it, unless the emulation is asked for.
    const mode: CommitMode = Bool.match(hasNativePrecommit(window) && preferred !== "emulated", {
      onTrue: () => "native",
      onFalse: () => "emulated",
    })

    // A claimed result is settled through the logical decision (which may outlive
    // this browser event). An unclaimed rejection, e.g. another listener's veto
    // before precommit, has no decision and must be reported by navigate itself.
    const claimed = new WeakSet<object>()
    const claim = (event: NavigateEvent) => {
      for (const envelope of Option.toArray(Option.liftPredicate(event.info, Predicate.isObjectOrArray))) claimed.add(envelope)
    }
    const unlessClaimed = (envelope: object, then: () => void) => () => {
      if (!claimed.has(envelope)) then()
    }

    const listen = (handler: NavigationHandler) =>
      Effect.gen(function*() {
        const runner = yield* makeRunner(handler)
        const handle = handlerOf(runner.fork)
        // Emulated: the decisions waiting for their second navigation, with the address
        // each is for. A marker that names none of them (used already, or copied by other
        // code) is no commit, and the navigation is taken as any other.
        const commitCount = MutableRef.make(0)
        const commits = new Map<string, { readonly decided: Commit; readonly href: string; readonly drawing: Drawing }>()
        const takeCommit = (envelope: InfoEnvelope) =>
          Option.flatMap(Option.fromUndefinedOr(envelope.commit), (marker) => {
            const waiting = Option.fromNullishOr(commits.get(marker))
            commits.delete(marker)
            return waiting
          })
        interface Attempt {
          readonly request: NavigationRequest
          readonly kind: Holdable
          readonly fiber: Fiber.Fiber<Decision>
          /** The drawing of the event that started it, which a replay carries on. */
          readonly drawing: Drawing
        }
        // Ownership of the same decision moves from the interrupted event to
        // the replay. Its original form, source, guard and loader stay together.
        interface Waiting {
          readonly attempt: Attempt
          readonly detach: () => void
        }
        interface Replay {
          readonly attempt: Attempt
          readonly envelope: object
        }
        /** A navigation the router holds before the URL moves, as its event gave it. */
        interface Held {
          readonly event: NavigateEvent
          readonly url: URL
          readonly request: NavigationRequest
          readonly kind: Holdable
          readonly info: RouterInfo
          /** The decision it carries on, if it is the replay of one that was waiting. */
          readonly resumed: Option.Option<Attempt>
        }
        const waiting = MutableRef.make(Option.none<Waiting>())
        const replay = MutableRef.make(Option.none<Replay>())
        const resumeHandle = yield* FiberHandle.make<void, never>()
        const resumeLater = yield* FiberHandle.runtime(resumeHandle)<never>()
        const discard = (attempt: Attempt) => runner.fork(Effect.gen(function*() {
          yield* Fiber.interrupt(attempt.fiber)
          const exit = yield* Fiber.await(attempt.fiber)
          yield* Exit.match(exit, { onFailure: () => Effect.void, onSuccess: abandoned })
        }))

        // Where each entry was left, by its key. Chromium's own restoration, called with
        // `event.scroll()` once the screen is drawn, put a list back where the page
        // left behind it had been scrolled, not where the list was left; this is the
        // same position, kept by the router and put back after the data is drawn.
        const positions = new Map<string, Position>()
        const keepPosition = () => {
          for (const entry of Option.toArray(Option.fromNullishOr(navigation.currentEntry))) {
            positions.set(entry.key, { left: window.scrollX, top: window.scrollY })
          }
        }
        // Positions of entries the browser drops go with them: each entry, with what
        // forgets it when it is disposed.
        const watched = new Map<NavigationHistoryEntry, () => void>()
        const watch = (entry: NavigationHistoryEntry) => {
          const forget = () => {
            positions.delete(entry.key)
            watched.delete(entry)
          }
          watched.set(entry, forget)
          entry.addEventListener("dispose", forget, { once: true })
        }

        /** The scroll of the entry arrived at: where the router kept it, for Back and
         * Forward, or the browser's own. */
        const scrolled = (event: NavigateEvent) => Effect.sync(() => {
          const kept = Option.filter(Option.fromNullishOr(positions.get(event.destination.key)), () => event.navigationType === "traverse")
          Option.match(kept, {
            onNone: () => event.scroll(),
            onSome: ({ left, top }) => window.scrollTo({ left, top, behavior: "instant" }),
          })
        })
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

        /** Makes again the navigation whose decision is waiting, which a navigation
         * that is not the router's to decide (a fragment, an action) interrupted. */
        const resumeWaiting = () => {
          for (const { attempt, detach } of Option.toArray(MutableRef.get(waiting))) {
            detach()
            const { request, kind } = attempt
            const envelope = wrapInfo(request.info)
            MutableRef.set(replay, Option.some({ attempt, envelope }))
            const stillReplaying = () => Option.exists(MutableRef.get(replay), (one) => one.envelope === envelope)
            resumeLater(Effect.asVoid(Effect.andThen(Effect.yieldNow, Effect.when(
              Effect.sync(() => {
                const result = navigation.navigate(request.url.href, { history: kind, state: request.entryState, info: envelope })
                result.committed?.catch(unlessClaimed(envelope, () => {
                  MutableRef.update(replay, Option.filter((one) => one.envelope !== envelope))
                  discard(attempt)
                }))
                quiet(result)
              }),
              Effect.sync(stillReplaying),
            ))))
          }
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

        /** Makes an attempt the one waiting, until it is detached. */
        const owning = (attempt: Attempt, signal: AbortSignal): Waiting => {
          const owns = () => Option.exists(MutableRef.get(waiting), (one) => one === own)
          // The abort precedes the replacing navigate event. Allow that event
          // to take ownership if it is a local fragment or an intercepted action.
          const abort = () => runner.fork(Effect.andThen(Effect.yieldNow, Effect.when(
            Effect.sync(() => {
              own.detach()
              discard(attempt)
            }),
            Effect.sync(owns),
          )))
          const own: Waiting = {
            attempt,
            detach: () => {
              MutableRef.update(waiting, Option.filter((one) => one !== own))
              signal.removeEventListener("abort", abort)
            },
          }
          MutableRef.set(waiting, Option.some(own))
          signal.addEventListener("abort", abort, { once: true })
          return own
        }

        /** Native: the browser holds the URL while the precommit handler decides. */
        const precommitted = ({ event, request, kind, resumed }: Held) => {
          const decided = MutableRef.make(Option.none<Commit>())
          const owner = MutableRef.make(Option.none<Waiting>())
          const drawing = MutableRef.make(drawingOf(event))
          event.intercept({
            focusReset: "manual",
            scroll: "manual",
            precommitHandler: handle(Effect.gen(function*() {
              claim(event)
              const attempt = Option.getOrElse(resumed, (): Attempt => ({ request, kind, fiber: runner.start(request), drawing: drawingOf(event) }))
              MutableRef.set(drawing, attempt.drawing)
              const own = owning(attempt, event.signal)
              MutableRef.set(owner, Option.some(own))
              // The attempt's own end stops the waiting. This handler's interruption does
              // not: that is the abort above, which leaves a turn for the next event.
              const exit = yield* Fiber.await(attempt.fiber)
              const refused = <E>(why: Effect.Effect<never, E>) => Effect.andThen(Effect.sync(own.detach), why)
              const commit = yield* Exit.match(exit, {
                onFailure: (cause) => refused(Effect.failCause(cause)),
                onSuccess: (decision) => Match.value(decision).pipe(
                  Match.tag("Cancel", () => refused(Effect.fail(new NavigationCancelled()))),
                  Match.tag("Commit", (commit) => Effect.succeed(commit)),
                  Match.exhaustive,
                ),
              })
              MutableRef.set(decided, Option.some(commit))
              keepPosition()
            }), event.signal),
            handler: () => {
              for (const own of Option.toArray(MutableRef.get(owner))) own.detach()
              return commitHandler(MutableRef.get(decided), event, MutableRef.get(drawing))()
            },
          })
        }

        /** Emulated (and a form posted to its own page, in both modes): keep the URL
         * where it is, load, then make the navigation again, as the kind it should be. */
        const replayed = ({ event, url, request, kind, info }: Held) => {
          claim(event)
          event.preventDefault()
          const fiber = runner.start(request)
          const again = (decided: Commit) => {
            const commit = `${url.href}#${MutableRef.incrementAndGet(commitCount)}`
            commits.set(commit, { decided, href: url.href, drawing: drawingOf(event) })
            keepPosition()
            const result = navigation.navigate(url.href, {
              history: kind,
              state: event.destination.getState(),
              info: wrapInfo({ ...info, key: Option.getOrNull(request.key) }, commit),
            })
            result.committed?.catch(() => {
              commits.delete(commit)
              runner.fork(abandoned(decided))
            })
            quiet(result)
          }
          runner.fork(Effect.map(Fiber.join(fiber), (decided) =>
            Match.value(decided).pipe(
              Match.tag("Commit", again),
              Match.tag("Cancel", () => undefined),
              Match.exhaustive,
            )))
        }

        const hold: { readonly [Mode in typeof mode]: (held: Held) => void } = { native: precommitted, emulated: replayed }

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
              const held = Bool.match(resubmits, { onTrue: () => replayed, onFalse: () => hold[mode] })
              held({ event, url, request, kind, info, resumed })
            },
          })
        }

        const onNavigate = (event: NavigateEvent) => {
          const url = new URL(event.destination.url)
          // The replay of a decision that was waiting: this event carries it on.
          const resumed = Option.map(Option.filter(MutableRef.get(replay), (one) => one.envelope === event.info), (one) => one.attempt)
          MutableRef.update(replay, Option.filter((one) => one.envelope !== event.info))
          const fragment = event.hashChange && event.navigationType !== "traverse" && event.destination.sameDocument
          const interceptable = event.canIntercept && event.downloadRequest === null && !event.defaultPrevented
          // A fragment of the same document is the browser's: what was waiting goes on.
          if (interceptable && fragment) return resumeWaiting()
          // A form the router runs as an action: the URL and the history stay as they are.
          const acted = interceptable && event.formData !== null && event.cancelable && handler.claims(url) &&
            handler.acts?.(url, event.formData, sourceKey(event), event.sourceElement ?? null) === true
          if (acted) {
            resumeWaiting()
            return event.preventDefault()
          }
          // Any other navigation replaces what was waiting, and its replay.
          for (const previous of Option.toArray(MutableRef.get(waiting))) {
            previous.detach()
            discard(previous.attempt)
          }
          for (const stale of Option.toArray(MutableRef.getAndSet(replay, Option.none()))) discard(stale.attempt)
          // Not the router's: left to the browser, and nothing of the router's goes on.
          if (!interceptable || !handler.claims(url)) {
            for (const attempt of Option.toArray(resumed)) discard(attempt)
            return void runner.cancel()
          }
          const envelope = envelopeOf(event.info)
          const info = envelope.effectRouter
          Option.match(Option.filter(takeCommit(envelope), (commit) => commit.href === url.href), {
            // Emulated: the second half of a navigation that is decided already.
            onSome: ({ decided, drawing }) =>
              event.intercept({ focusReset: "manual", scroll: "manual", handler: commitHandler(Option.some(decided), event, drawing) }),
            onNone: () => taken(event, url, info, resumed),
          })
        }

        yield* listening(navigation, "navigate", onNavigate)
        yield* listening(navigation, "currententrychange", () => {
          for (const entry of navigation.entries().filter((entry) => !watched.has(entry))) watch(entry)
        })
        yield* Effect.addFinalizer(() => Effect.sync(() => {
          for (const one of Option.toArray(MutableRef.get(waiting))) one.detach()
          for (const [entry, forget] of watched) entry.removeEventListener("dispose", forget)
          watched.clear()
          commits.clear()
          MutableRef.set(replay, Option.none())
        }))
      })

    // updateCurrentEntry throws a DataCloneError for a value it cannot keep: an Option.
    const writeState = Option.liftThrowable((state: unknown) => navigation.updateCurrentEntry({ state }))

    const backend = Navigation.of({
      currentUrl: () => new URL(navigation.currentEntry!.url!),
      currentEntryId: () => navigation.currentEntry?.id,
      currentState: () => navigation.currentEntry!.getState(),
      activation: () => navigation.activation?.navigationType ?? "push",
      // A value that cannot be cloned, or over the browser's limit, is not written: the
      // entry keeps what it had, and the screen is built again from the URL next time.
      setState: (state) => void writeState(state),
      listen,
      navigate: (url, { history = "auto", info, state, onAbort = () => undefined }) => {
        const envelope = wrapInfo(info)
        // A state of `undefined` is no state: the browser reads the option as absent.
        const result = navigation.navigate(url, { history, info: envelope, state })
        result.committed?.catch(unlessClaimed(envelope, onAbort))
        quiet(result)
        return {
          committed: Option.match(Option.fromNullishOr(result.committed), {
            onNone: () => Effect.void,
            onSome: (committed) => Effect.asVoid(Effect.tryPromise({ try: () => committed, catch: () => new NavigationCancelled() })),
          }),
        }
      },
      traverse: (delta) => {
        const target = Arr.get(navigation.entries(), navigation.currentEntry!.index + delta)
        for (const entry of Option.toArray(target)) quiet(navigation.traverseTo(entry.key))
      },
      reload: (info) => {
        quiet(navigation.reload({ info: wrapInfo(info) }))
      },
    })
    return Context.make(Navigation, backend).pipe(Context.add(BrowserNavigation, BrowserNavigation.of({ mode })))
  })

/** The browser's Navigation API, with the native deferred commit where the
 * browser has it and the emulation elsewhere. `prefer` forces one of the two. It
 * provides the history, and how it commits (`BrowserNavigation`). The history is the
 * window's given (an iframe's, a popup's), and the page's own by default. */
export const layerBrowser = (prefer?: CommitMode, window?: Window): Layer.Layer<Navigation | BrowserNavigation, NavigationUnsupported> =>
  Layer.effectContext(makeBrowser(prefer, Option.fromNullishOr(window)))
