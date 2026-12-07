import {
  Array as Arr, Boolean as Bool, Cause, Context, Effect, Exit, Fiber, FiberHandle, FiberSet, Layer, Match, MutableRef, Option,
  Predicate, Schema, Scope,
} from "effect"
import { detached } from "../core/services"

/**
 * How a navigation is held until its data is ready, before the URL moves.
 *
 * - `native`: the browser's own deferred commit, `intercept({ precommitHandler })`
 *   (Chromium 141+). The address bar, the tab's spinner and the stop button are the
 *   browser's for as long as the load takes.
 * - `emulated`: for a browser with the Navigation API and no precommit handler
 *   (Safari 26.2). The `navigate` event is cancelled with `preventDefault()`, the data
 *   is loaded with the URL still where it was, and then the same navigation is made
 *   again, marked in `info`, and intercepted to commit at once.
 * - `memory`: no browser at all, for tests. Entries are kept in an array.
 */
/** The browser has no Navigation API. Every engine has shipped it (Safari in 26.2). */
export class NavigationUnsupported extends Schema.TaggedError<NavigationUnsupported>()("NavigationUnsupported", {}) {
  override get message() {
    return "Este navegador no tiene la Navigation API."
  }
}

export const CommitMode = Schema.Literals(["native", "emulated", "memory"])
export type CommitMode = typeof CommitMode.Type

export const NavigationKind = Schema.Literals(["push", "replace", "reload", "traverse"])
export type NavigationKind = typeof NavigationKind.Type

/** What the router puts in `navigation.navigate(url, { info })`. Read back from a
 * `navigate` event, where any code may have put anything, it is decoded. */
export const RouterInfo = Schema.Struct({
  /** The navigation started by `router.navigate`, so that its result can be told. */
  token: Schema.optional(Schema.String),
  /** Tells apart two links to the same address, for the feedback each shows. */
  key: Schema.optional(Schema.NullOr(Schema.String)),
  /** Emulated mode: the second half of a navigation whose data is already loaded. */
  commit: Schema.optional(Schema.String),
  /** How many redirects (a guard's) led here: a chain of them is cut, never looped. */
  redirects: Schema.optional(Schema.Number),
})
export type RouterInfo = typeof RouterInfo.Type

const InfoEnvelope = Schema.Struct({ effectRouter: RouterInfo })

/** The scroll position of an entry. */
const Position = Schema.Struct({ left: Schema.Number, top: Schema.Number })
type Position = typeof Position.Type

/** A navigation the router is asked to decide. */
export const NavigationRequest = Schema.Struct({
  url: Schema.instanceOf(URL),
  kind: NavigationKind,
  /** True while the URL has not moved: the navigation can still be cancelled and
   * leave the user where they were. False for Back, Forward and reload. */
  deferred: Schema.Boolean,
  formData: Schema.NullOr(Schema.instanceOf(FormData)),
  info: RouterInfo,
  /** `data-router-link` of the element that started it, if any. */
  key: Schema.NullOr(Schema.String),
  /** What started it, as the platform has it: on the web, the link or the form's
   * submitter (`event.sourceElement`). Opaque to the core, which only hands it on. */
  source: Schema.optional(Schema.Unknown),
  /** The state of the entry being navigated to: for Back and Forward, what was saved there. */
  entryState: Schema.Unknown,
  /** The browser already drew a transition for it (a swipe back). */
  drawnByBrowser: Schema.Boolean,
  /** The first screen of the document: nobody moved the focus there, so it stays put. */
  initial: Schema.optional(Schema.Boolean),
})
export type NavigationRequest = typeof NavigationRequest.Type

/** What the router decided. `Cancel` is data; `Commit` carries the Effect that draws
 * the screen, which no schema describes, so the union stays a type. */
export const Cancel = Schema.TaggedStruct("Cancel", {})
interface Commit {
  readonly _tag: "Commit"
  readonly render: Effect.Effect<void>
  /** Told instead of `render` when the browser never commits what was decided:
   * a navigation aborted between its resolved precommit handler and its commit. */
  readonly abandon?: Effect.Effect<void>
  /** The screen on display is updated in place (only its query changed): the scroll
   * and the focus stay where they are. */
  readonly inPlace?: boolean
}
export type Decision = Commit | typeof Cancel.Type

const isCommit = (decision: Decision): decision is Commit => decision._tag === "Commit"

/** What a decision the browser will never commit is told: a Commit's `abandon`. */
const abandoned = (decision: Decision): Effect.Effect<void> =>
  Match.value(decision).pipe(
    Match.tag("Commit", (commit) => commit.abandon ?? Effect.void),
    Match.tag("Cancel", () => Effect.void),
    Match.exhaustive,
  )


export interface NavigationHandler {
  /** Whether the router answers for this address. Others are left to the browser. */
  readonly claims: (url: URL) => boolean
  /** Runs before the URL moves (when `request.deferred`) and says whether to move it. */
  readonly decide: (request: NavigationRequest) => Effect.Effect<Decision>
  /** A request that was replaced by another, or stopped by the browser, before it committed. */
  readonly dropped: (request: NavigationRequest) => void
  /** A form posted to an address whose route has an action of the form's `intent`:
   * the router runs it, and says so. The navigation is then cancelled, and the URL
   * and the history stay as they are. */
  readonly acts?: (url: URL, formData: FormData, key: string | null, source: unknown) => boolean
}

/**
 * The history, as an Effect service: the tag declares what it does (functions and
 * Effects over the browser's history, or an array in memory), and `NavigationShape`
 * is derived from it.
 */
export class Navigation extends Context.Service<Navigation, {
  readonly mode: CommitMode
  readonly currentUrl: () => URL
  /** Identity of the current entry, including replacement at the same address. */
  readonly currentEntryId?: () => unknown
  readonly currentState: () => unknown
  /** How the document itself was reached: a reload, a traversal, a push. */
  readonly activation: () => NavigationKind
  readonly setState: (state: unknown) => void
  readonly listen: (handler: NavigationHandler) => Effect.Effect<void, never, Scope.Scope>
  readonly navigate: (
    url: string,
    options: { readonly history?: "push" | "replace" | "auto"; readonly info: RouterInfo; readonly state?: unknown; readonly onAbort?: () => void },
  ) => void | { readonly committed?: Promise<unknown> | undefined }
  readonly traverse: (delta: number) => void
  readonly reload: (info: RouterInfo) => void
}>()("effect-router/Navigation") {}

/** What the history does: the service's own shape, derived from its tag. */
export type NavigationShape = Navigation["Service"]

// The bridge to the browser's handlers -----------------------------------------

/** The navigation is not to go on: its data failed at its origin, or a newer one
 * replaced it. The browser hears it as a rejected handler, and cancels. */
export class NavigationCancelled extends Schema.TaggedError<NavigationCancelled>()("NavigationCancelled", {}) {}

/** A signal that never aborts: what a handler nobody stops is tied to. */
const unaborted = new AbortController().signal

/** Calls `stop` when the signal aborts, or at once if it already has (no event will
 * say so). Gives how to stop listening. */
const whenAborted = (signal: AbortSignal, stop: () => void) => {
  signal.addEventListener("abort", stop, { once: true })
  if (signal.aborted) stop()
  return () => signal.removeEventListener("abort", stop)
}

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
 * scope. Its success lets the navigation go on. Its expected failure
 * (`NavigationCancelled`), or its interruption, rejects with an `AbortError`: how a
 * handler tells the browser to cancel. A defect rejects with the defect itself, so
 * the browser reports it as it is. The event's `signal` aborted (the user pressed
 * Stop, another navigation started) interrupts the fiber; aborted already, the
 * Effect never starts. Nothing else in the router rejects to speak to the browser.
 */
export const handlerOf = (fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>) =>
(effect: Effect.Effect<void, NavigationCancelled>, signal: AbortSignal = unaborted) =>
(): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(cancelled())
    const fiber = fork(effect)
    const forget = whenAborted(signal, () => void fork(Fiber.interrupt(fiber)))
    fiber.addObserver((exit) => {
      forget()
      Exit.match(exit, { onSuccess: () => resolve(), onFailure: (cause) => reject(rejection(cause)) })
    })
  })

// One navigation at a time --------------------------------------------------

/**
 * Runs each request in a fiber of a `FiberHandle`, which interrupts the one before
 * it: the latest intention wins. Everything it starts from a DOM callback runs in
 * the scope's own runtime, and ends with it.
 */
const makeRunner = Effect.fnUntraced(function*(handler: NavigationHandler) {
  const handle = yield* FiberHandle.make<Decision, never>()
  // Detached from the span they are made under: each navigation starts its own trace.
  const decide = yield* detached(FiberHandle.runtime(handle)<never>())
  const fork = yield* detached(FiberSet.makeRuntime<never>())
  // Install the fiber in the handle before a guard can synchronously start its successor.
  const start = (request: NavigationRequest): Fiber.Fiber<Decision> =>
    decide(Effect.andThen(Effect.yieldNow, () => handler.decide(request)).pipe(
      Effect.onInterrupt(() => Effect.sync(() => handler.dropped(request))),
    ))

  return {
    start,
    handle: handlerOf(fork),
    interruptOn: (signal: AbortSignal, fiber: Fiber.Fiber<Decision>) => {
      fiber.addObserver(whenAborted(signal, () => void fork(Fiber.interrupt(fiber))))
    },
    cancel: () => fork(FiberHandle.clear(handle)),
    fork: (effect: Effect.Effect<unknown>) => fork(effect),
  }
})

type Runner = Effect.Success<ReturnType<typeof makeRunner>>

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

const routerInfo = (info: unknown): RouterInfo =>
  Option.match(Schema.decodeUnknownOption(InfoEnvelope)(info), { onNone: () => ({}), onSome: (envelope) => envelope.effectRouter })

/** The router tells how a navigation went by its own means; the browser's promises
 * reject whenever one is cancelled or replaced, which is expected here. */
const quiet = (result: NavigationResult) => {
  result.committed?.catch(() => undefined)
  result.finished?.catch(() => undefined)
}

export const changesFragment = (from: URL, to: URL): boolean =>
  from.origin === to.origin && from.pathname === to.pathname && from.search === to.search && from.hash !== to.hash

const wrapInfo = (info: RouterInfo) => ({ effectRouter: info })

/** `data-router-link` of the element that started a navigation, of whatever document. */
const sourceKey = (event: NavigateEvent): string | null =>
  event.sourceElement?.getAttribute("data-router-link") ?? null

export const hasNativePrecommit = (): boolean =>
  typeof window !== "undefined" && "NavigationPrecommitController" in window

/** The history of this document, where the browser has the Navigation API and the
 * document an entry in it. */
const historyHere = (): Option.Option<typeof globalThis.navigation> =>
  Option.filter(Option.fromNullishOr(globalThis.window?.navigation), (navigation) => navigation.currentEntry !== null)

/** What can be held before the URL moves: a push or a replace. Back, Forward and
 * reload have moved it already. */
type Holdable = "push" | "replace"
const isHoldable = (kind: NavigationKind): kind is Holdable => kind === "push" || kind === "replace"

const makeBrowser = (preferred?: "native" | "emulated") =>
  Effect.gen(function*() {
    const navigation = yield* Effect.fromOption(historyHere(), () => new NavigationUnsupported())
    // Native where the browser has it, unless the emulation is asked for.
    const mode: "native" | "emulated" = Bool.match(hasNativePrecommit() && preferred !== "emulated", {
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
        // Emulated: the decisions waiting for their second navigation, with the address
        // each is for. A marker that names none of them (used already, or copied by other
        // code) is no commit, and the navigation is taken as any other.
        const commitCount = MutableRef.make(0)
        const commits = new Map<string, { readonly decided: Commit; readonly href: string }>()
        const takeCommit = (info: RouterInfo) =>
          Option.flatMap(Option.fromNullishOr(info.commit), (marker) => {
            const waiting = Option.fromNullishOr(commits.get(marker))
            commits.delete(marker)
            return waiting
          })
        interface Attempt {
          readonly request: NavigationRequest
          readonly kind: Holdable
          readonly fiber: Fiber.Fiber<Decision>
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
        /** Draws what was decided, then puts the scroll back. Not tied to the event's
         * signal: a screen being drawn is drawn whole. */
        const drawn = (decided: Option.Option<Decision>, event: NavigateEvent): Effect.Effect<void> =>
          Option.match(Option.filter(decided, isCommit), {
            onNone: () => scrolled(event),
            onSome: (commit) => Effect.andThen(commit.render, Bool.match(commit.inPlace ?? false, {
              // The same screen, updated: the page stays where the reader left it.
              onTrue: () => Effect.void,
              onFalse: () => scrolled(event),
            })),
          })
        const commitHandler = (decided: Option.Option<Decision>, event: NavigateEvent) =>
          runner.handle(drawn(decided, event))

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
            handler: runner.handle(Effect.gen(function*() {
              // Committed by now: the entry is the destination, and WebKit gives its
              // state here but not on `event.destination` before the commit.
              const state = event.destination.getState() ?? navigation.currentEntry?.getState()
              const fiber = runner.start({ ...request, entryState: state })
              // The decision stops with the event; the screen, once decided, is drawn whole.
              runner.interruptOn(event.signal, fiber)
              yield* drawn(Option.some(yield* Fiber.join(fiber)), event)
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
          event.intercept({
            focusReset: "manual",
            scroll: "manual",
            precommitHandler: runner.handle(Effect.gen(function*() {
              claim(event)
              const attempt = Option.getOrElse(resumed, (): Attempt => ({ request, kind, fiber: runner.start(request) }))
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
              return commitHandler(MutableRef.get(decided), event)()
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
            commits.set(commit, { decided, href: url.href })
            keepPosition()
            const result = navigation.navigate(url.href, {
              history: kind,
              state: event.destination.getState(),
              info: wrapInfo({ ...info, key: request.key, commit }),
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
            formData: event.formData,
            info: {
              token: info.token,
              key: info.key,
              ...Option.match(Option.fromUndefinedOr(info.redirects), { onNone: () => ({}), onSome: (redirects) => ({ redirects }) }),
            },
            key: info.key ?? sourceKey(event),
            source: event.sourceElement ?? null,
            entryState: event.destination.getState(),
            drawnByBrowser: event.hasUAVisualTransition,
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
          const info = routerInfo(event.info)
          Option.match(Option.filter(takeCommit(info), (commit) => commit.href === url.href), {
            // Emulated: the second half of a navigation that is decided already.
            onSome: ({ decided }) =>
              event.intercept({ focusReset: "manual", scroll: "manual", handler: commitHandler(Option.some(decided), event) }),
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

    return Navigation.of({
      mode,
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
        return result
      },
      traverse: (delta) => {
        const target = Arr.get(navigation.entries(), navigation.currentEntry!.index + delta)
        for (const entry of Option.toArray(target)) quiet(navigation.traverseTo(entry.key))
      },
      reload: (info) => {
        quiet(navigation.reload({ info: wrapInfo(info) }))
      },
    })
  })

/** The browser's Navigation API, with the native deferred commit where the
 * browser has it and the emulation elsewhere. `prefer` forces one of the two. */
export const layerBrowser = (prefer?: "native" | "emulated") => Layer.effect(Navigation, makeBrowser(prefer))

// Memory --------------------------------------------------------------------

/** One entry of the history in memory. Its state is written as the browser's is. */
export const MemoryEntry = Schema.Struct({
  url: Schema.instanceOf(URL),
  state: Schema.mutableKey(Schema.Unknown),
})
export type MemoryEntry = typeof MemoryEntry.Type

/** The history in memory: the entry it is at, those before it and those after it.
 * There is always one it is at. */
const MemoryHistory = Schema.Struct({
  back: Schema.Array(MemoryEntry),
  at: MemoryEntry,
  forward: Schema.Array(MemoryEntry),
})
type MemoryHistory = typeof MemoryHistory.Type

const entriesOf = (history: MemoryHistory): ReadonlyArray<MemoryEntry> => [...history.back, history.at, ...history.forward]

/** How an entry comes into the history: after the one it is at, in place of those
 * that were ahead; or in the place of the one it is at. */
const entered: { readonly [Kind in Holdable]: (entry: MemoryEntry) => (history: MemoryHistory) => MemoryHistory } = {
  push: (entry) => (history) => ({ back: [...history.back, history.at], at: entry, forward: [] }),
  replace: (entry) => (history) => ({ ...history, at: entry }),
}

/** The history `delta` entries from where it is, if it has one there. */
const traversed = (history: MemoryHistory, delta: number): Option.Option<MemoryHistory> => {
  const entries = entriesOf(history)
  const index = history.back.length + delta
  return Option.map(Arr.get(entries, index), (at) => ({ back: entries.slice(0, index), at, forward: entries.slice(index + 1) }))
}

// structuredClone throws a DataCloneError for a value it cannot copy: an Option.
const cloneState = Option.liftThrowable((state: unknown): unknown => structuredClone(state))

/** Entries in an array, for tests. A navigation to an address the router does not
 * claim is pushed as it is, as a document load would be. */
export const makeMemory = (
  initial: string,
  options: { readonly state?: unknown; readonly activation?: NavigationKind } = {},
) =>
  Effect.gen(function*() {
    const history = MutableRef.make<MemoryHistory>({ back: [], at: { url: new URL(initial), state: options.state }, forward: [] })
    const at = () => MutableRef.get(history).at
    /** Who decides the navigations, while someone listens. */
    const listener = MutableRef.make(Option.none<{ readonly handler: NavigationHandler; readonly runner: Runner }>())

    const go = (runner: Runner, request: NavigationRequest, commit: () => void) => {
      const fiber = runner.start(request)
      runner.fork(Effect.flatMap(Fiber.join(fiber), (decided) =>
        Match.value(decided).pipe(
          Match.tag("Commit", ({ render }) => Effect.andThen(Effect.sync(commit), render)),
          Match.tag("Cancel", () => Effect.void),
          Match.exhaustive,
        )).pipe(Effect.ignore))
    }
    /** Back, Forward and reload: the history has moved already, and the router follows
     * if it is listening. */
    const moved = (kind: "traverse" | "reload", info: RouterInfo) => {
      const { url, state } = at()
      for (const { runner } of Option.toArray(MutableRef.get(listener))) {
        go(runner, { url, kind, deferred: false, formData: null, info, key: null, entryState: state, drawnByBrowser: false }, () => undefined)
      }
    }

    const backend = Navigation.of({
      mode: "memory",
      currentUrl: () => at().url,
      currentEntryId: at,
      currentState: () => at().state,
      activation: () => options.activation ?? "push",
      // As the browser's: a value that cannot be cloned is not written, and the entry
      // keeps what it had.
      setState: (state) => {
        for (const kept of Option.toArray(cloneState(state))) at().state = kept
      },
      listen: (handler) =>
        Effect.gen(function*() {
          const runner = yield* makeRunner(handler)
          MutableRef.set(listener, Option.some({ handler, runner }))
          yield* Effect.addFinalizer(() => Effect.sync(() => MutableRef.set(listener, Option.none())))
        }),
      navigate: (raw, { history: how = "auto", info, state }) => {
        const from = at().url
        const url = new URL(raw, from)
        const kind: Holdable = Bool.match(how === "replace" || (how === "auto" && url.href === from.href), {
          onTrue: () => "replace",
          onFalse: () => "push",
        })
        const commit = () => void MutableRef.update(history, entered[kind]({ url, state }))
        // A fragment of the same address is the history's own: what is being decided goes on.
        if (changesFragment(from, url)) return commit()
        const listening = MutableRef.get(listener)
        Option.match(Option.filter(listening, ({ handler }) => handler.claims(url)), {
          onNone: () => {
            for (const { runner } of Option.toArray(listening)) runner.cancel()
            commit()
          },
          onSome: ({ runner }) =>
            go(runner, { url, kind, deferred: true, formData: null, info, key: info.key ?? null, entryState: state, drawnByBrowser: false }, commit),
        })
      },
      traverse: (delta) => {
        for (const next of Option.toArray(traversed(MutableRef.get(history), delta))) {
          MutableRef.set(history, next)
          moved("traverse", {})
        }
      },
      reload: (info) => moved("reload", info),
    })
    return {
      backend,
      entries: () => entriesOf(MutableRef.get(history)).map((entry) => entry.url.pathname + entry.url.search + entry.url.hash),
      index: () => MutableRef.get(history).back.length,
      /** The current entry's state, as the router wrote it. */
      state: () => at().state,
      /** Writes the current entry's state behind the router's back, as another script could. */
      setState: (state: unknown) => {
        at().state = state
      },
    }
  })

export const layerMemory = (initial: string) =>
  Layer.effect(Navigation, Effect.map(makeMemory(initial), ({ backend }) => backend))
