import { Context, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { NavigationUnsupported } from "./errors"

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
export type CommitMode = "native" | "emulated" | "memory"

export type NavigationKind = "push" | "replace" | "reload" | "traverse"

/** What the router puts in `navigation.navigate(url, { info })`. */
export interface RouterInfo {
  /** The navigation started by `router.navigate`, so that its result can be told. */
  readonly token?: string | undefined
  /** Tells apart two links to the same address, for the feedback each shows. */
  readonly key?: string | null | undefined
  /** Emulated mode: the second half of a navigation whose data is already loaded. */
  readonly commit?: string | undefined
}

export interface NavigationRequest {
  readonly url: URL
  readonly kind: NavigationKind
  /** True while the URL has not moved: the navigation can still be cancelled and
   * leave the user where they were. False for Back, Forward and reload. */
  readonly deferred: boolean
  readonly formData: FormData | null
  readonly info: RouterInfo
  /** `data-router-link` of the element that started it, if any. */
  readonly key: string | null
  /** The state of the entry being navigated to: for Back and Forward, what was saved there. */
  readonly entryState: unknown
  /** The browser already drew a transition for it (a swipe back). */
  readonly drawnByBrowser: boolean
  /** The first screen of the document: nobody moved the focus there, so it stays put. */
  readonly initial?: boolean
}

export type Decision =
  | { readonly _tag: "Commit"; readonly render: Effect.Effect<void> }
  | { readonly _tag: "Cancel" }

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
  readonly acts?: (url: URL, formData: FormData, key: string | null) => boolean
}

export interface NavigationBackendShape {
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
}

export class NavigationBackend extends Context.Service<NavigationBackend, NavigationBackendShape>()(
  "effect-router/NavigationBackend",
) {}

// One navigation at a time --------------------------------------------------

/** Runs each request in a fiber of its own, and interrupts the one before it:
 * the latest intention wins. */
function makeRunner(context: Context.Context<never>, handler: NavigationHandler) {
  const run = Effect.runForkWith(context)
  let latest: { fiber: Fiber.Fiber<Decision>; request: NavigationRequest } | null = null
  const resumed = new Set<string>()

  function start(request: NavigationRequest) {
    // The new one starts before the one it replaces is interrupted: a load both ask
    // for (the same link pressed twice) then always has someone waiting for it, and
    // the data cache, which interrupts a load nobody waits for, keeps it going.
    const replaced = latest
    const fiber = run(
      handler.decide(request).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            // Let a navigation that is about to be resumed claim its token first.
            setTimeout(() => {
              const token = request.info.token
              if (token && resumed.delete(token)) return
              handler.dropped(request)
            }, 0)
          })
        ),
      ),
    )
    if (replaced) run(Fiber.interrupt(replaced.fiber))
    const own = { fiber, request }
    latest = own
    fiber.addObserver(() => {
      if (latest === own) latest = null
    })
    return fiber
  }

  function decision(fiber: Fiber.Fiber<Decision>): Promise<Decision> {
    return new Promise((resolve, reject) =>
      fiber.addObserver((exit) =>
        Exit.isSuccess(exit) ? resolve(exit.value) : reject(new DOMException("Navigation replaced", "AbortError"))
      )
    )
  }

  function interruptOn(signal: AbortSignal, fiber: Fiber.Fiber<Decision>) {
    if (signal.aborted) run(Fiber.interrupt(fiber))
    else signal.addEventListener("abort", () => run(Fiber.interrupt(fiber)), { once: true })
  }

  return {
    start,
    decision,
    interruptOn,
    /** Stops the navigation waiting for its data: another document is being loaded. */
    cancel: () => {
      if (latest) run(Fiber.interrupt(latest.fiber))
    },
    /** A resumed navigation that will not be made after all: its interruption is a drop. */
    forget: (token: string | undefined) => token && resumed.delete(token),
    render: (effect: Effect.Effect<void>) => Effect.runPromiseWith(context)(effect),
    /** A token whose navigation will be made again: its interruption is no drop. */
    resume: (token: string | undefined) => token && resumed.add(token),
  }
}

// The browser ---------------------------------------------------------------

const routerInfo = (info: unknown): RouterInfo =>
  typeof info === "object" && info !== null && "effectRouter" in info ? (info.effectRouter as RouterInfo) : {}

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
        const runner = makeRunner(yield* Effect.context<never>(), handler)
        // Emulated: the decisions waiting for their second navigation, with the address
        // each is for. A marker that names none of them (used already, or copied by other
        // code) is no commit, and the navigation is taken as any other.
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
        // A waiting navigation to be made again after a jump: until it is, any other
        // navigation replaces it, and it is dropped.
        let resuming: { readonly timer: ReturnType<typeof setTimeout>; readonly again: Waiting } | null = null

        // Where each entry was left, by its key. Chromium's own restoration, called with
        // `event.scroll()` once the screen is drawn, put a list back where the page
        // left behind it had been scrolled, not where the list was left; this is the
        // same position, kept by the router and put back after the data is drawn.
        const positions = new Map<string, { readonly left: number; readonly top: number }>()
        const keepPosition = () => {
          const entry = navigation.currentEntry
          if (entry) positions.set(entry.key, { left: window.scrollX, top: window.scrollY })
        }
        // An entry the browser let go of has no position to keep.
        const onDispose = (event: Event) => {
          const entry = event.target as NavigationHistoryEntry
          positions.delete(entry.key)
        }

        const commitHandler = (decision: () => Decision | undefined, event: NavigateEvent) => async () => {
          const chosen = decision()
          if (chosen?._tag === "Commit") await runner.render(chosen.render)
          const kept = event.navigationType === "traverse" ? positions.get(event.destination.key) : undefined
          if (kept === undefined) event.scroll()
          else window.scrollTo({ left: kept.left, top: kept.top, behavior: "instant" })
        }

        const resumeWaiting = () => {
          if (!waiting) return
          const again = waiting
          waiting = null
          runner.resume(again.info.token)
          const timer = setTimeout(() => {
            resuming = null
            quiet(navigation.navigate(again.url.href, { history: again.kind, state: again.state, info: wrapInfo(again.info) }))
          }, 0)
          resuming = { timer, again }
        }

        /** A newer navigation came first: the one to be made again is not, and says so. */
        const dropResuming = () => {
          if (!resuming) return
          clearTimeout(resuming.timer)
          runner.forget(resuming.again.info.token)
          handler.dropped(resuming.again.request)
          resuming = null
        }

        const onNavigate = (event: NavigateEvent) => {
          if (!event.canIntercept || event.downloadRequest !== null) return
          const url = new URL(event.destination.url)
          const own = routerInfo(event.info)
          if (resuming && !(own.token && own.token === resuming.again.info.token)) dropResuming()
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
          if (event.formData && event.cancelable && handler.acts?.(url, event.formData, sourceKey(event))) {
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
            info: { token: info.token, key: info.key },
            key: info.key ?? sourceKey(event),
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
              handler: async () => {
                // Committed by now: the entry is the destination, and WebKit gives its
                // state here but not on `event.destination` before the commit.
                const state = event.destination.getState() ?? navigation.currentEntry?.getState()
                const fiber = runner.start({ ...request, entryState: state })
                runner.interruptOn(event.signal, fiber)
                decided = await runner.decision(fiber)
                await commitHandler(() => decided, event)()
              },
            })
            return
          }

          if (mode === "native" && !resubmits) {
            let decided: Decision | undefined
            event.intercept({
              focusReset: "manual",
              scroll: "manual",
              precommitHandler: async () => {
                const fiber = runner.start(request)
                runner.interruptOn(event.signal, fiber)
                // Made again after a jump, it keeps the link it came from.
                const own = { url, info: { ...info, key: request.key }, kind, state: event.destination.getState(), request }
                waiting = own
                try {
                  decided = await runner.decision(fiber)
                  if (waiting === own) waiting = null
                } catch (error) {
                  // Aborted. The navigation that aborted it is dispatched in this same
                  // task, but microtasks run in between: leave `waiting` for it to see.
                  setTimeout(() => {
                    if (waiting === own) waiting = null
                  }, 0)
                  throw error
                }
                if (decided._tag === "Cancel") throw new DOMException("The load failed at its source", "AbortError")
                keepPosition()
              },
              handler: commitHandler(() => decided, event),
            })
            return
          }

          // Emulated (and a form posted to its own page, in both modes): keep the URL
          // where it is, load, then make the navigation again, as the kind it should be.
          event.preventDefault()
          const fiber = runner.start(request)
          void runner.decision(fiber).then((decided) => {
            if (decided._tag !== "Commit") return
            const commit = crypto.randomUUID()
            commits.set(commit, { decided, href: url.href })
            keepPosition()
            quiet(navigation.navigate(url.href, {
              history: kind,
              state: event.destination.getState(),
              info: wrapInfo({ ...info, key: request.key, commit }),
            }))
          }, () => undefined)
        }

        navigation.addEventListener("navigate", onNavigate)
        // Positions of entries the browser drops go with them.
        const onEntryChange = () => {
          for (const entry of navigation.entries()) entry.addEventListener("dispose", onDispose, { once: true })
        }
        navigation.addEventListener("currententrychange", onEntryChange)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            navigation.removeEventListener("navigate", onNavigate)
            navigation.removeEventListener("currententrychange", onEntryChange)
            if (resuming) clearTimeout(resuming.timer)
          })
        )
      })

    return NavigationBackend.of({
      mode,
      currentUrl: () => new URL(navigation.currentEntry!.url!),
      currentState: () => navigation.currentEntry!.getState(),
      activation: () => {
        const type = navigation.activation?.navigationType
        return type === "reload" || type === "traverse" || type === "replace" ? type : "push"
      },
      setState: (state) => {
        try {
          navigation.updateCurrentEntry({ state })
        } catch {
          // A value that cannot be cloned, or over the browser's limit: the entry keeps
          // what it had, and the screen is built again from the URL on the next visit.
        }
      },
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
export const layerBrowser = (prefer?: "native" | "emulated") => Layer.effect(NavigationBackend, makeBrowser(prefer))

// Memory --------------------------------------------------------------------

export interface MemoryEntry {
  readonly url: URL
  state: unknown
}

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
    let runner: ReturnType<typeof makeRunner> | null = null

    const go = (request: NavigationRequest, commit: () => void) => {
      if (!runner) return
      const fiber = runner.start(request)
      void runner.decision(fiber).then(async (decided) => {
        if (decided._tag !== "Commit") return
        commit()
        await runner!.render(decided.render)
      }, () => undefined)
    }

    const backend = NavigationBackend.of({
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
          runner = makeRunner(yield* Effect.context<never>(), h)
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
  Layer.effect(NavigationBackend, Effect.map(makeMemory(initial), ({ backend }) => backend))
