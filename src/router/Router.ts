import { Cause, Clock, Deferred, Effect, Fiber, FiberSet, Result, Scope, Stream, SubscriptionRef } from "effect"
import { InvalidRouteParams, LoadDefect, LoadFailed, NavigationAborted, RouteNotFound } from "./errors"
import type { LoadError } from "./errors"
import { NavigationBackend } from "./NavigationBackend"
import type { CommitMode, Decision, NavigationRequest } from "./NavigationBackend"
import { match, rank, runLoader, selectRoute } from "./Route"
import type { AnyRoute, DataOf, ErrorOf, Match, ParamsOf, ServicesOf } from "./Route"

// What is on screen ---------------------------------------------------------

type ScreenOf<Rt> = Rt extends AnyRoute ?
    | {
      readonly _tag: "Loading"
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
    }
    | {
      readonly _tag: "Ready"
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly data: DataOf<Rt>
    }
    | {
      readonly _tag: "Failed"
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly error: LoadError<ErrorOf<Rt>>
    }
    | {
      readonly _tag: "Invalid"
      readonly href: string
      readonly routeId: Rt["id"]
      readonly error: InvalidRouteParams
    }
  : never

/** A screen per route: narrowing on `_tag` and `routeId` gives the route's own
 * params, data and errors, with no cast. */
export type Screen<Rt extends AnyRoute> =
  | ScreenOf<Rt>
  | { readonly _tag: "NotFound"; readonly href: string; readonly routeId: null; readonly error: RouteNotFound }

export interface Pending {
  readonly href: string
  readonly key: string | null
}

export interface LinkFailure<E> extends Pending {
  readonly error: LoadError<E>
}

/** Where the data on screen came from. */
export type Source = "network" | "cache" | "stale-cache"

export interface RouterState<Rt extends AnyRoute> {
  readonly screen: Screen<Rt>
  /** A navigation that is loading. `key` is null for Back, Forward and reload,
   * which no link started. */
  readonly pending: Pending | null
  /** The last navigation that failed at its source, kept until the next one. */
  readonly linkFailure: LinkFailure<ErrorOf<Rt>> | null
  /** Ephemeral UI of the entry on screen, kept in the history entry. Data never is. */
  readonly view: unknown
  readonly source: Source
  readonly mode: CommitMode
}

export interface LinkState<E> {
  readonly href: string
  readonly status: "idle" | "loading" | "error"
  readonly error: LoadError<E> | null
}

export interface Committed {
  readonly _tag: "Committed"
  readonly href: string
}

/** The address is not the router's: the browser loads it as a document. */
export interface DocumentLoad {
  readonly _tag: "DocumentLoad"
  readonly href: string
}

export interface RouterOptions<Rt extends AnyRoute> {
  readonly routes: ReadonlyArray<Rt>
  /** What takes the focus once a screen is drawn. Defaults to the first element
   * marked `data-router-focus`. Not run for the first screen. */
  readonly focus?: () => HTMLElement | null
}

export interface Router<Rt extends AnyRoute> {
  readonly mode: CommitMode
  readonly state: SubscriptionRef.SubscriptionRef<RouterState<Rt>>
  readonly changes: Stream.Stream<RouterState<Rt>>
  /** The state now, for a renderer that has to draw inside the commit. */
  readonly snapshot: () => RouterState<Rt>
  /** Called synchronously on every change: a view transition and the scroll
   * restoration need the document drawn before the commit ends. */
  readonly subscribe: (listener: (state: RouterState<Rt>) => void) => () => void
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "push" | "replace" },
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | LoadError<ErrorOf<Rt>>>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  readonly link: (state: RouterState<Rt>, href: string, key?: string) => LinkState<ErrorOf<Rt>>
  /** Keeps a piece of UI state in the current history entry, for Back and Forward. */
  readonly setView: (view: unknown) => Effect.Effect<void>
  /** Runs an effect for the screen on display: it is interrupted when another takes its place. */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
}

const STATE_KEY = "effect-router"

const address = (url: URL) => url.pathname + url.search + url.hash
const cacheKey = (route: AnyRoute, url: URL) => `${route.id}\u0000${url.pathname}${url.search}`

const viewIn = (entryState: unknown): unknown => {
  if (typeof entryState !== "object" || entryState === null || !(STATE_KEY in entryState)) return null
  const own = entryState[STATE_KEY]
  return typeof own === "object" && own !== null && "view" in own ? own.view : null
}

interface CacheEntry {
  inflight: Fiber.Fiber<unknown, unknown> | null
  value: { readonly data: unknown; readonly at: number } | null
}

export const make = <Rt extends AnyRoute>(
  options: RouterOptions<Rt>,
): Effect.Effect<Router<Rt>, never, NavigationBackend | Scope.Scope | ServicesOf<Rt>> =>
  Effect.gen(function*() {
    const backend = yield* NavigationBackend
    const scope = yield* Scope.Scope
    const services = yield* Effect.context<ServicesOf<Rt>>()
    const routes = rank(options.routes)
    const tokens = new Map<string, Deferred.Deferred<Committed, NavigationAborted | LoadError<ErrorOf<Rt>>>>()
    const cache = new Map<string, CacheEntry>()
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    const listeners = new Set<(state: RouterState<Rt>) => void>()
    const focusTarget = options.focus ??
      (() => typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-router-focus]"))

    const initialUrl = backend.currentUrl()
    let current: RouterState<Rt> = {
      screen: initialScreen(initialUrl),
      pending: null,
      linkFailure: null,
      view: null,
      source: "network",
      mode: backend.mode,
    }
    const ref = yield* SubscriptionRef.make(current)

    function initialScreen(url: URL): Screen<Rt> {
      const found = match(routes, url)
      if (!found) return notFound(url)
      if (found.invalid) return invalid(url, found)
      return { _tag: "Loading", href: address(url), routeId: found.route.id, params: found.params } as Screen<Rt>
    }

    function notFound(url: URL): Screen<Rt> {
      const href = address(url)
      return { _tag: "NotFound", href, routeId: null, error: new RouteNotFound({ href }) }
    }

    function invalid(url: URL, found: Match & { invalid: InvalidRouteParams }): Screen<Rt> {
      return { _tag: "Invalid", href: address(url), routeId: found.route.id, error: found.invalid } as Screen<Rt>
    }

    const publish = (patch: Partial<RouterState<Rt>>) =>
      Effect.suspend(() => {
        current = { ...current, ...patch }
        for (const listener of listeners) listener(current)
        return SubscriptionRef.set(ref, current)
      })

    const settle = (token: string | undefined, outcome: Result.Result<Committed, NavigationAborted | LoadError<ErrorOf<Rt>>>) =>
      Effect.suspend(() => {
        const deferred = token ? tokens.get(token) : undefined
        if (!deferred) return Effect.void
        return Result.isSuccess(outcome)
          ? Deferred.succeed(deferred, outcome.success)
          : Deferred.fail(deferred, outcome.failure)
      })

    // The cache -------------------------------------------------------------

    const asLoadError = (route: AnyRoute) => (cause: Cause.Cause<unknown>) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
      const failure = Cause.findError(cause)
      return Effect.fail<LoadError<ErrorOf<Rt>>>(
        Result.isSuccess(failure)
          ? new LoadFailed({ routeId: route.id, error: failure.success as ErrorOf<Rt> })
          : new LoadDefect({ routeId: route.id, cause }),
      )
    }

    /** One load per route and address at a time, shared by every navigation that
     * asks for it. A navigation that is replaced stops waiting; the load goes on and
     * its result is kept, so the same link pressed again, or the navigation made
     * again after a jump to an anchor, joins it instead of starting over. */
    const read = (found: Match & { invalid: null }, url: URL, formData: FormData | null, force: boolean) =>
      Effect.gen(function*() {
        const key = cacheKey(found.route, url)
        const now = yield* Clock.currentTimeMillis
        const entry = cache.get(key) ?? { inflight: null, value: null }
        cache.set(key, entry)
        if (!force && entry.value) {
          const stale = now - entry.value.at > found.route.staleMillis
          return { data: entry.value.data, source: stale ? "stale-cache" as const : "cache" as const }
        }
        if (force || !entry.inflight) {
          const load = Effect.suspend(() => {
            const controller = new AbortController()
            const run = found.route[runLoader]({ params: found.params, url, signal: controller.signal, formData })
            return (run as Effect.Effect<unknown, unknown, ServicesOf<Rt>>).pipe(
              Effect.onInterrupt(() => Effect.sync(() => controller.abort())),
            )
          }).pipe(
            Effect.provide(services),
            Effect.tap((data) =>
              Effect.map(Clock.currentTimeMillis, (at) => {
                entry.value = { data, at }
              })
            ),
            Effect.ensuring(Effect.sync(() => {
              if (entry.inflight === fiber) entry.inflight = null
            })),
          )
          const fiber: Fiber.Fiber<unknown, unknown> = yield* Effect.forkIn(load, scope)
          entry.inflight = fiber
        }
        const data = yield* Fiber.join(entry.inflight!).pipe(Effect.catchCause(asLoadError(found.route)))
        return { data, source: "network" as const }
      })

    const revalidate = (found: Match & { invalid: null }, url: URL) =>
      read(found, url, null, true).pipe(
        Effect.flatMap(({ data }) =>
          current.screen.href === address(url) && current.screen._tag === "Ready"
            ? publish({ screen: { ...current.screen, data } as Screen<Rt>, source: "network" })
            : Effect.void
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      )

    // Drawing ---------------------------------------------------------------

    const draw = (patch: Partial<RouterState<Rt>>, request: NavigationRequest | null) =>
      Effect.gen(function*() {
        yield* FiberSet.clear(screenFibers)
        const from = routes.find((route) => route.id === current.screen.routeId)
        const to = routes.find((route) => route.id === patch.screen?.routeId)
        const types = [from?.exit, to?.enter].filter((type): type is string => Boolean(type))
        const canTransition = request !== null && !request.drawnByBrowser && types.length > 0 &&
          typeof document !== "undefined" && typeof document.startViewTransition === "function" &&
          !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
          patch.screen?.href !== current.screen.href
        if (canTransition) {
          const transition = document.startViewTransition({
            types,
            update: () => Effect.runPromise(publish(patch)),
          })
          transition.ready.catch(() => undefined)
          transition.finished.catch(() => undefined)
          yield* Effect.promise(() => transition.updateCallbackDone.catch(() => undefined))
        } else {
          yield* publish(patch)
        }
        if (request) focusTarget()?.focus({ preventScroll: true })
      })

    // A navigation ----------------------------------------------------------

    const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
      Effect.gen(function*() {
        const { url } = request
        const href = address(url)
        const token = request.info.token
        const found = match(routes, url)
        const view = request.kind === "traverse" || request.kind === "reload" ? viewIn(request.entryState) : null

        const commit = (patch: Partial<RouterState<Rt>>, after?: Effect.Effect<unknown>): Decision => ({
          _tag: "Commit",
          render: Effect.gen(function*() {
            yield* draw({ pending: null, linkFailure: null, view, source: "network", ...patch }, request)
            yield* settle(token, Result.succeed({ _tag: "Committed", href }))
            if (after) yield* after
          }),
        })

        if (!found) return commit({ screen: notFound(url) })
        if (found.invalid) return commit({ screen: invalid(url, found) })

        yield* publish({ pending: { href, key: request.key }, linkFailure: null })
        const force = request.kind === "reload" || request.formData !== null
        const loaded = yield* Effect.result(read(found, url, request.formData, force))
        const base = { href, routeId: found.route.id, params: found.params }

        if (Result.isFailure(loaded)) {
          const error = loaded.failure
          const placement = error._tag === "LoadFailed" ? found.route.placementOf(error.error) : "destination"
          if (request.deferred && placement === "source") {
            yield* publish({ pending: null, linkFailure: { href, key: request.key, error } })
            yield* settle(token, Result.fail(error))
            return { _tag: "Cancel" } as const
          }
          return commit({ screen: { ...base, _tag: "Failed", error } as Screen<Rt> })
        }

        const { data, source } = loaded.success
        return commit(
          { screen: { ...base, _tag: "Ready", data } as Screen<Rt>, source },
          source === "stale-cache" ? revalidate(found, url) : undefined,
        )
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.suspend(() =>
            current.pending?.href === address(request.url) ? publish({ pending: null }) : Effect.void
          )
        ),
      )

    yield* backend.listen({
      claims: (url) => url.origin === initialUrl.origin && selectRoute(routes, url.pathname) !== null,
      decide,
      dropped: (request) => {
        const token = request.info.token
        if (token) Effect.runFork(settle(token, Result.fail(new NavigationAborted({ href: address(request.url) }))))
      },
    })

    // The first screen: nothing is restored but the entry's own UI state. Its data
    // comes from the loader, so a reload never shows what an earlier visit loaded.
    const first = yield* decide({
      url: initialUrl,
      kind: backend.activation(),
      deferred: false,
      formData: null,
      info: {},
      key: null,
      entryState: backend.currentState(),
      drawnByBrowser: false,
    })
    if (first._tag === "Commit") yield* Effect.forkIn(first.render, scope)

    const router: Router<Rt> = {
      mode: backend.mode,
      state: ref,
      changes: SubscriptionRef.changes(ref),
      snapshot: () => current,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      navigate: (raw, { history = "push", key } = {}) =>
        Effect.gen(function*() {
          const url = new URL(raw, backend.currentUrl())
          const href = address(url)
          if (url.origin !== initialUrl.origin || !selectRoute(routes, url.pathname)) {
            backend.navigate(url.href, { history, info: {} })
            return { _tag: "DocumentLoad", href } as const
          }
          const token = crypto.randomUUID()
          const deferred = yield* Deferred.make<Committed, NavigationAborted | LoadError<ErrorOf<Rt>>>()
          tokens.set(token, deferred)
          backend.navigate(url.href, { history, info: { token, key: key ?? null } })
          return yield* Deferred.await(deferred).pipe(Effect.ensuring(Effect.sync(() => tokens.delete(token))))
        }),
      back: Effect.sync(() => backend.traverse(-1)),
      forward: Effect.sync(() => backend.traverse(1)),
      reload: Effect.sync(() => backend.reload({})),
      link: (state, raw, key) => {
        const href = address(new URL(raw, backend.currentUrl()))
        const same = (pending: Pending | null) => pending?.href === href && (key === undefined || pending.key === key)
        const error = same(state.linkFailure) ? state.linkFailure!.error : null
        return { href, status: same(state.pending) ? "loading" : error ? "error" : "idle", error }
      },
      setView: (view) =>
        Effect.suspend(() => {
          const entry = backend.currentState()
          const base = typeof entry === "object" && entry !== null ? entry : {}
          backend.setState({ ...base, [STATE_KEY]: { view } })
          return publish({ view })
        }),
      forScreen: (effect) => FiberSet.run(screenFibers, effect) as never,
    }
    return router
  })

export const Router = { make }
