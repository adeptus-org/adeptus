import { Cause, Context, Effect, Exit, Fiber, FiberHandle, FiberSet, Layer, Option, Ref, Result, Schema, Scope } from "effect"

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
export type Decision =
  | {
    readonly _tag: "Commit"
    readonly render: Effect.Effect<void>
    /** Told instead of `render` when the browser never commits what was decided:
     * a navigation aborted between its resolved precommit handler and its commit. */
    readonly abandon?: Effect.Effect<void>
    /** The screen on display is updated in place (only its query changed): the scroll
     * and the focus stay where they are. */
    readonly inPlace?: boolean
  }
  | typeof Cancel.Type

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
  readonly currentState: () => unknown
  /** How the document itself was reached: a reload, a traversal, a push. */
  readonly activation: () => NavigationKind
  readonly setState: (state: unknown) => void
  readonly listen: (handler: NavigationHandler) => Effect.Effect<void, never, Scope.Scope>
  readonly navigate: (
    url: string,
    options: { readonly history?: "push" | "replace" | "auto"; readonly info: RouterInfo; readonly state?: unknown },
  ) => void
  readonly traverse: (delta: number) => void
  readonly reload: (info: RouterInfo) => void
}>()("effect-router/Navigation") {}

/** What the history does: the service's own shape, derived from its tag. */
export type NavigationShape = Navigation["Service"]

// The bridge to the browser's handlers -----------------------------------------

/** The navigation is not to go on: its data failed at its origin, or a newer one
 * replaced it. The browser hears it as a rejected handler, and cancels. */
export class NavigationCancelled extends Schema.TaggedError<NavigationCancelled>()("NavigationCancelled", {}) {}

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
(effect: Effect.Effect<void, NavigationCancelled>, signal?: AbortSignal) =>
(): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    const cancelled = () => new DOMException("The navigation was cancelled", "AbortError")
    if (signal?.aborted) return reject(cancelled())
    const fiber = fork(effect)
    const stop = () => void fork(Fiber.interrupt(fiber))
    signal?.addEventListener("abort", stop, { once: true })
    fiber.addObserver((exit) => {
      signal?.removeEventListener("abort", stop)
      if (Exit.isSuccess(exit)) return resolve()
      const failure = Cause.findError(exit.cause)
      const cancel = Cause.hasInterruptsOnly(exit.cause) || Result.isSuccess(failure)
      reject(cancel ? cancelled() : Cause.squash(exit.cause))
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
  const decide = yield* FiberHandle.runtime(handle)<never>()
  const fork = yield* FiberSet.makeRuntime<never>()
  // The tokens of navigations about to be made again after a jump: their interruption
  // is no drop.
  const resumed = yield* Ref.make<ReadonlySet<string>>(new Set())

  const start = (request: NavigationRequest): Fiber.Fiber<Decision> =>
    decide(handler.decide(request).pipe(
      Effect.onInterrupt(() =>
        Effect.gen(function*() {
          // A navigation that is about to be made again claims its token in the same
          // task; a turn of the clock lets it.
          yield* Effect.sleep(0)
          const token = request.info.token
          const kept = token !== undefined && (yield* Ref.modify(resumed, (all) => {
            if (!all.has(token)) return [false, all] as const
            const rest = new Set(all)
            rest.delete(token)
            return [true, rest] as const
          }))
          if (!kept) handler.dropped(request)
        }).pipe(Effect.forkDetach, Effect.asVoid)
      ),
    ))

  return {
    start,
    /** An Effect as a handler of the Navigation API, run in the scope (`handlerOf`). */
    handle: handlerOf(fork),
    /** Interrupts the request when the browser aborts its navigation. */
    interruptOn: (signal: AbortSignal, fiber: Fiber.Fiber<Decision>) => {
      if (signal.aborted) fork(Fiber.interrupt(fiber))
      else signal.addEventListener("abort", () => fork(Fiber.interrupt(fiber)), { once: true })
    },
    /** Stops the navigation waiting for its data: another document is being loaded. */
    cancel: () => fork(FiberHandle.clear(handle)),
    /** Runs an effect from a DOM callback, in the scope. */
    fork: (effect: Effect.Effect<unknown>) => fork(effect),
    resume: (token: string | undefined) => token && fork(Ref.update(resumed, (all) => new Set(all).add(token))),
    /** A resumed navigation that will not be made after all: its interruption is a drop. */
    forget: (token: string | undefined) =>
      token && fork(Ref.update(resumed, (all) => {
        const rest = new Set(all)
        rest.delete(token)
        return rest
      })),
  }
})

/** A DOM event listener for as long as the scope lasts. */
const listening = <T extends EventTarget>(target: T, type: string, listener: (event: any) => void) =>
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

const wrapInfo = (info: RouterInfo) => ({ effectRouter: info })

const sourceKey = (event: NavigateEvent): string | null => {
  const source = event.sourceElement
  return source instanceof HTMLElement ? source.dataset.routerLink ?? null : null
}

export const hasNativePrecommit = (): boolean =>
  typeof window !== "undefined" && "NavigationPrecommitController" in window

const makeBrowser = (preferred?: "native" | "emulated") =>
  Effect.gen(function*() {
    const navigation = typeof window !== "undefined" ? window.navigation : undefined
    if (!navigation?.currentEntry) return yield* new NavigationUnsupported()
    const mode: "native" | "emulated" = preferred === "native" && hasNativePrecommit()
      ? "native"
      : preferred === "emulated" || !hasNativePrecommit()
      ? "emulated"
      : "native"

    const listen = (handler: NavigationHandler) =>
      Effect.gen(function*() {
        const runner = yield* makeRunner(handler)
        // Emulated: the decisions waiting for their second navigation, with the address
        // each is for. A marker that names none of them (used already, or copied by other
        // code) is no commit, and the navigation is taken as any other.
        let commitCount = 0
        const commits = new Map<string, { readonly decided: Decision & { _tag: "Commit" }; readonly href: string }>()
        // Native mode: the navigation waiting in its precommit handler. The browser
        // aborts it when any other navigation starts, a jump to an anchor among them.
        interface Waiting {
          readonly url: URL
          readonly info: RouterInfo
          readonly kind: "push" | "replace"
          readonly state: unknown
          readonly request: NavigationRequest
        }
        let waiting: Waiting | null = null
        // A waiting navigation to be made again after a jump: a fiber that does it a turn
        // later, unless another navigation comes first, which replaces it and drops it.
        const resumeHandle = yield* FiberHandle.make<void, never>()
        const resumeLater = yield* FiberHandle.runtime(resumeHandle)<never>()
        let resuming: Waiting | null = null

        // Where each entry was left, by its key. Chromium's own restoration, called with
        // `event.scroll()` once the screen is drawn, put a list back where the page
        // left behind it had been scrolled, not where the list was left; this is the
        // same position, kept by the router and put back after the data is drawn.
        const positions = new Map<string, Position>()
        const keepPosition = () => {
          const entry = navigation.currentEntry
          if (entry) positions.set(entry.key, { left: window.scrollX, top: window.scrollY })
        }
        // An entry the browser let go of has no position to keep.
        const onDispose = (event: Event) => {
          if (event.target instanceof NavigationHistoryEntry) positions.delete(event.target.key)
        }

        /** Draws what was decided, then puts the scroll back. Not tied to the event's
         * signal: a screen being drawn is drawn whole. */
        const drawn = (decision: () => Decision | undefined, event: NavigateEvent) =>
          Effect.gen(function*() {
            const chosen = decision()
            if (chosen?._tag === "Commit") yield* chosen.render
            // The same screen, updated: the page stays where the reader left it.
            if (chosen?._tag === "Commit" && chosen.inPlace) return
            const kept = event.navigationType === "traverse" ? positions.get(event.destination.key) : undefined
            if (kept === undefined) event.scroll()
            else window.scrollTo({ left: kept.left, top: kept.top, behavior: "instant" })
          })
        const commitHandler = (decision: () => Decision | undefined, event: NavigateEvent) =>
          runner.handle(drawn(decision, event))

        const resumeWaiting = () => {
          if (!waiting) return
          const again = waiting
          waiting = null
          runner.resume(again.info.token)
          resuming = again
          resumeLater(Effect.sleep(0).pipe(Effect.andThen(Effect.sync(() => {
            resuming = null
            quiet(navigation.navigate(again.url.href, { history: again.kind, state: again.state, info: wrapInfo(again.info) }))
          }))))
        }

        /** A newer navigation came first: the one to be made again is not, and says so. */
        const dropResuming = () => {
          if (!resuming) return
          runner.fork(FiberHandle.clear(resumeHandle))
          runner.forget(resuming.info.token)
          handler.dropped(resuming.request)
          resuming = null
        }

        const onNavigate = (event: NavigateEvent) => {
          if (!event.canIntercept || event.downloadRequest !== null) return
          const url = new URL(event.destination.url)
          const own = routerInfo(event.info)
          if (resuming && !(own.token && own.token === resuming.info.token)) dropResuming()
          if (event.hashChange && event.navigationType !== "traverse" && event.destination.sameDocument) {
            // A jump within the page never touches a load. Native mode only: the
            // browser has just aborted the navigation that was waiting, so it is made
            // again once the jump is done. Its load lives in the router's cache and
            // goes on, so the second attempt joins it instead of starting over.
            resumeWaiting()
            return
          }
          if (!handler.claims(url)) {
            // Another document: nothing the router was loading will take the screen.
            runner.cancel()
            return
          }
          if (event.formData && event.cancelable && handler.acts?.(url, event.formData, sourceKey(event), event.sourceElement ?? null)) {
            // Native mode: the browser has just aborted a navigation waiting for its
            // data; it is made again, as after a jump to an anchor.
            resumeWaiting()
            event.preventDefault()
            return
          }
          const info = routerInfo(event.info)

          const pendingCommit = info.commit ? commits.get(info.commit) : undefined
          if (info.commit) commits.delete(info.commit)
          if (pendingCommit && pendingCommit.href === url.href) {
            event.intercept({
              focusReset: "manual",
              scroll: "manual",
              handler: commitHandler(() => pendingCommit.decided, event),
            })
            return
          }

          // A form posted to the page it is on would push a second entry of the same
          // address, which the browser does for a POST: Back would then stay on the
          // page. It replaces its entry instead.
          const resubmits = event.formData !== null && event.navigationType === "push" &&
            event.cancelable && url.href === navigation.currentEntry?.url
          const kind = resubmits ? "replace" : event.navigationType
          const deferred = (kind === "push" || kind === "replace") && event.cancelable
          const request: NavigationRequest = {
            url,
            kind,
            deferred,
            formData: event.formData,
            info: { token: info.token, key: info.key, ...(info.redirects !== undefined ? { redirects: info.redirects } : {}) },
            key: info.key ?? sourceKey(event),
            source: event.sourceElement ?? null,
            entryState: event.destination.getState(),
            drawnByBrowser: event.hasUAVisualTransition,
          }

          if (!deferred) {
            // Back, Forward and reload: the URL is about to move, and cannot be held. The
            // handler holds the navigation open until the data is there, so the scroll
            // position is put back on the page as it will be, not on the one before it.
            keepPosition()
            let decided: Decision | undefined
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
                decided = yield* Fiber.join(fiber)
                yield* drawn(() => decided, event)
              })),
            })
            return
          }

          if (mode === "native" && !resubmits) {
            let decided: Decision | undefined
            let committed = false
            // Aborted after its precommit handler resolved and before the browser
            // committed it: its handler never runs, so the decision is abandoned.
            event.signal.addEventListener("abort", () => {
              if (!committed && decided?._tag === "Commit" && decided.abandon) runner.fork(decided.abandon)
            }, { once: true })
            event.intercept({
              focusReset: "manual",
              scroll: "manual",
              precommitHandler: runner.handle(
                Effect.gen(function*() {
                  const fiber = runner.start(request)
                  runner.interruptOn(event.signal, fiber)
                  // Made again after a jump, it keeps the link it came from.
                  const own = { url, info: { ...info, key: request.key }, kind, state: event.destination.getState(), request }
                  waiting = own
                  decided = yield* Fiber.join(fiber).pipe(
                    // Aborted. The navigation that aborted it is dispatched in this same
                    // task, but microtasks run in between: leave `waiting` for it to see.
                    Effect.onInterrupt(() =>
                      Effect.sync(() =>
                        runner.fork(Effect.sleep(0).pipe(Effect.andThen(Effect.sync(() => {
                          if (waiting === own) waiting = null
                        }))))
                      )
                    ),
                  )
                  if (waiting === own) waiting = null
                  // The load failed at its source: the URL stays, and the browser is told.
                  if (decided._tag === "Cancel") return yield* new NavigationCancelled()
                  keepPosition()
                }),
                event.signal,
              ),
              handler: () => {
                committed = true
                return commitHandler(() => decided, event)()
              },
            })
            return
          }

          // Emulated (and a form posted to its own page, in both modes): keep the URL
          // where it is, load, then make the navigation again, as the kind it should be.
          event.preventDefault()
          const fiber = runner.start(request)
          runner.fork(Effect.map(Fiber.join(fiber), (decided) => {
            if (decided._tag !== "Commit") return
            const commit = `${url.href}#${++commitCount}`
            commits.set(commit, { decided, href: url.href })
            keepPosition()
            quiet(navigation.navigate(url.href, {
              history: kind,
              state: event.destination.getState(),
              info: wrapInfo({ ...info, key: request.key, commit }),
            }))
          }))
        }

        yield* listening(navigation, "navigate", onNavigate)
        // Positions of entries the browser drops go with them.
        yield* listening(navigation, "currententrychange", () => {
          for (const entry of navigation.entries()) entry.addEventListener("dispose", onDispose, { once: true })
        })
      })

    // updateCurrentEntry throws a DataCloneError for a value it cannot keep: an Option.
    const writeState = Option.liftThrowable((state: unknown) => navigation.updateCurrentEntry({ state }))

    return Navigation.of({
      mode,
      currentUrl: () => new URL(navigation.currentEntry!.url!),
      currentState: () => navigation.currentEntry!.getState(),
      activation: () => {
        const type = navigation.activation?.navigationType
        return type === "reload" || type === "traverse" || type === "replace" ? type : "push"
      },
      // A value that cannot be cloned, or over the browser's limit, is not written: the
      // entry keeps what it had, and the screen is built again from the URL next time.
      setState: (state) => void writeState(state),
      listen,
      navigate: (url, { history = "auto", info, state }) => {
        const options: NavigationNavigateOptions = { history, info: wrapInfo(info) }
        if (state !== undefined) options.state = state
        quiet(navigation.navigate(url, options))
      },
      traverse: (delta) => {
        const entries = navigation.entries()
        const target = entries[navigation.currentEntry!.index + delta]
        if (target) quiet(navigation.traverseTo(target.key))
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

/** Entries in an array, for tests. A navigation to an address the router does not
 * claim is pushed as it is, as a document load would be. */
export const makeMemory = (
  initial: string,
  options: { readonly state?: unknown; readonly activation?: NavigationKind } = {},
) =>
  Effect.gen(function*() {
    const entries: Array<MemoryEntry> = [{ url: new URL(initial), state: options.state }]
    let index = 0
    let handler: NavigationHandler | null = null
    let runner: Effect.Success<ReturnType<typeof makeRunner>> | null = null

    const go = (request: NavigationRequest, commit: () => void) => {
      if (!runner) return
      const fiber = runner.start(request)
      runner.fork(Effect.gen(function*() {
        const decided = yield* Fiber.join(fiber)
        if (decided._tag !== "Commit") return
        commit()
        yield* decided.render
      }).pipe(Effect.ignore))
    }

    const backend = Navigation.of({
      mode: "memory",
      currentUrl: () => entries[index]!.url,
      currentState: () => entries[index]!.state,
      activation: () => options.activation ?? "push",
      setState: (state) => {
        entries[index]!.state = structuredClone(state)
      },
      listen: (h) =>
        Effect.gen(function*() {
          handler = h
          runner = yield* makeRunner(h)
          yield* Effect.addFinalizer(() => Effect.sync(() => (handler = runner = null)))
        }),
      navigate: (raw, { history = "auto", info, state }) => {
        const url = new URL(raw, entries[index]!.url)
        const replace = history === "replace" || (history === "auto" && url.href === entries[index]!.url.href)
        const commit = () => {
          const entry = { url, state }
          if (replace) entries[index] = entry
          else {
            entries.splice(index + 1, Infinity, entry)
            index++
          }
        }
        if (!handler?.claims(url)) return commit()
        go({
          url,
          kind: replace ? "replace" : "push",
          deferred: true,
          formData: null,
          info,
          key: info.key ?? null,
          entryState: state,
          drawnByBrowser: false,
        }, commit)
      },
      traverse: (delta) => {
        const target = entries[index + delta]
        if (!target) return
        index += delta
        go({
          url: target.url,
          kind: "traverse",
          deferred: false,
          formData: null,
          info: {},
          key: null,
          entryState: target.state,
          drawnByBrowser: false,
        }, () => undefined)
      },
      reload: (info) =>
        go({
          url: entries[index]!.url,
          kind: "reload",
          deferred: false,
          formData: null,
          info,
          key: null,
          entryState: entries[index]!.state,
          drawnByBrowser: false,
        }, () => undefined),
    })
    return {
      backend,
      entries: () => entries.map((entry) => entry.url.pathname + entry.url.search),
      index: () => index,
      /** The current entry's state, as the router wrote it. */
      state: () => entries[index]!.state,
      /** Writes the current entry's state behind the router's back, as another script could. */
      setState: (state: unknown) => {
        entries[index]!.state = state
      },
    }
  })

export const layerMemory = (initial: string) =>
  Layer.effect(Navigation, Effect.map(makeMemory(initial), ({ backend }) => backend))
