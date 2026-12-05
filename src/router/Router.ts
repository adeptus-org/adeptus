import { Cause, Clock, Deferred, Effect, Fiber, FiberSet, Option, Result, Schema, Scope, Stream, SubscriptionRef } from "effect"
import { InvalidRouteParams, LoadDefect, LoadFailed, NavigationAborted, RouteNotFound } from "./errors"
import type { LoadError } from "./errors"
import { install } from "./Motion"
import { NavigationBackend } from "./NavigationBackend"
import type { CommitMode, Decision, NavigationRequest } from "./NavigationBackend"
import { match, rank, runLoader, selectRoute } from "./Route"
import type {
  AnyRoute,
  DataOf,
  ErrorOf,
  Match,
  ParamsOf,
  ResourceState,
  ResourcesOf,
  ServicesOf,
  VisitTypeOf,
} from "./Route"

// What is on screen ---------------------------------------------------------

type ScreenOf<Rt> = Rt extends AnyRoute ?
    | {
      readonly _tag: "Loading"
      readonly screenId: number
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
    }
    | {
      readonly _tag: "Ready"
      readonly screenId: number
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly data: DataOf<Rt>
      /** Each resource's own state: they arrive after the screen is drawn. */
      readonly resources: ResourcesOf<Rt>
      /** This visit's state, decoded from the history entry with the route's schema. */
      readonly visit: VisitTypeOf<Rt> | null
    }
    | {
      readonly _tag: "Failed"
      readonly screenId: number
      readonly href: string
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly error: LoadError<ErrorOf<Rt>>
    }
    | {
      readonly _tag: "Invalid"
      readonly screenId: number
      readonly href: string
      readonly routeId: Rt["id"]
      readonly error: InvalidRouteParams
    }
  : never

/** A screen per route: narrowing on `_tag` and `routeId` gives the route's own
 * params, data, resources, visit and errors, with no cast. `screenId` changes when
 * another screen is drawn, and stays when the same one is updated in place. */
export type Screen<Rt extends AnyRoute> =
  | ScreenOf<Rt>
  | {
    readonly _tag: "NotFound"
    readonly screenId: number
    readonly href: string
    readonly routeId: null
    readonly error: RouteNotFound
  }

export interface Pending {
  readonly href: string
  readonly key: string | null
}

export interface LinkFailure<E> extends Pending {
  readonly error: LoadError<E>
}

/** Where the data on screen came from. */
export type Source = "network" | "cache" | "stale-cache" | "persisted"

export interface RouterState<Rt extends AnyRoute> {
  readonly screen: Screen<Rt>
  /** A navigation that is loading. `key` is null for Back, Forward and reload,
   * which no link started. */
  readonly pending: Pending | null
  /** The last navigation that failed at its origin, kept until the next one. */
  readonly linkFailure: LinkFailure<ErrorOf<Rt>> | null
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
  readonly routes: ReadonlyArray<Rt>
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
  /** Writes this visit's state into the current history entry, encoded with the
   * route's `visit` schema. Does nothing unless that route's screen is on display. */
  readonly setVisit: <R extends Rt>(route: R, visit: VisitTypeOf<R>) => Effect.Effect<void>
  /** Runs an effect for the screen on display: it is interrupted when another takes its place. */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
}

const STATE_KEY = "effect-router"

const address = (url: URL) => url.pathname + url.search + url.hash
const cacheKey = (route: AnyRoute, url: URL) => `${route.id}\u0000${url.pathname}${url.search}`
const resourceKey = (route: AnyRoute, url: URL, name: string) => `${cacheKey(route, url)}\u0000${name}`

/** What the router keeps in a history entry, under its own key. */
interface OwnState {
  readonly visit?: unknown
  /** The loader's data, encoded, with the address it was loaded for. */
  readonly data?: { readonly href: string; readonly value: unknown }
  readonly resources?: Readonly<Record<string, unknown>>
}

const ownState = (entryState: unknown): OwnState => {
  if (typeof entryState !== "object" || entryState === null || !(STATE_KEY in entryState)) return {}
  const own = entryState[STATE_KEY]
  return typeof own === "object" && own !== null ? own : {}
}

const storedVisit = (entryState: unknown): unknown => ownState(entryState).visit

interface CacheEntry {
  inflight: Fiber.Fiber<unknown, unknown> | null
  value: { readonly data: unknown; readonly at: number } | null
}

type Found = Match & { invalid: null }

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
    let screens = 0
    const nextScreen = () => ++screens

    const initialUrl = backend.currentUrl()
    let current: RouterState<Rt> = {
      screen: initialScreen(initialUrl),
      pending: null,
      linkFailure: null,
      source: "network",
      mode: backend.mode,
    }
    const ref = yield* SubscriptionRef.make(current)

    function initialScreen(url: URL): Screen<Rt> {
      const found = match(routes, url)
      if (!found) return notFound(url)
      if (found.invalid) return invalid(url, found)
      return loading(url, found)
    }

    function loading(url: URL, found: Found): Screen<Rt> {
      const id = nextScreen()
      return { _tag: "Loading", screenId: id, href: address(url), routeId: found.route.id, params: found.params } as Screen<
        Rt
      >
    }

    function notFound(url: URL): Screen<Rt> {
      const href = address(url)
      return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
    }

    function invalid(url: URL, found: Match & { invalid: InvalidRouteParams }): Screen<Rt> {
      return {
        _tag: "Invalid",
        screenId: nextScreen(),
        href: address(url),
        routeId: found.route.id,
        error: found.invalid,
      } as Screen<Rt>
    }

    const publish = (patch: Partial<RouterState<Rt>>) =>
      Effect.suspend(() => {
        current = { ...current, ...patch }
        for (const listener of listeners) listener(current)
        return SubscriptionRef.set(ref, current)
      })

    /** Changes the screen on display in place, if it is still the one given. */
    const updateScreen = (screenId: number, change: (screen: Screen<Rt> & { _tag: "Ready" }) => Partial<Screen<Rt>>) =>
      Effect.suspend(() => {
        const screen = current.screen
        if (screen.screenId !== screenId || screen._tag !== "Ready") return Effect.void
        return publish({ screen: { ...screen, ...change(screen as Screen<Rt> & { _tag: "Ready" }) } as Screen<Rt> })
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

    const asLoadError = (routeId: string) => (cause: Cause.Cause<unknown>) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
      const failure = Cause.findError(cause)
      return Effect.fail<LoadError<ErrorOf<Rt>>>(
        Result.isSuccess(failure)
          ? new LoadFailed({ routeId, error: failure.success as ErrorOf<Rt> })
          : new LoadDefect({ routeId, cause }),
      )
    }

    /** What the cache holds under a key, without loading anything. */
    const peek = (key: string, staleMillis: number, now: number) => {
      const value = cache.get(key)?.value
      return value ? { data: value.data, stale: now - value.at > staleMillis } : null
    }

    /** One load per key at a time, shared by everything that asks for it. A
     * navigation that is replaced stops waiting; the load goes on and its result is
     * kept, so the same link pressed again, or the navigation made again after a
     * jump to an anchor, joins it instead of starting over. Loader data and each
     * resource have keys of their own. */
    const readKey = (
      key: string,
      staleMillis: number,
      routeId: string,
      load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, unknown>,
      force: boolean,
    ) =>
      Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const entry = cache.get(key) ?? { inflight: null, value: null }
        cache.set(key, entry)
        if (!force && entry.value) {
          const stale = now - entry.value.at > staleMillis
          return { data: entry.value.data, source: stale ? "stale-cache" as const : "cache" as const }
        }
        if (force || !entry.inflight) {
          const run = Effect.suspend(() => {
            const controller = new AbortController()
            return (load(controller.signal) as Effect.Effect<unknown, unknown, ServicesOf<Rt>>).pipe(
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
          const fiber: Fiber.Fiber<unknown, unknown> = yield* Effect.forkIn(run, scope)
          entry.inflight = fiber
        }
        const data = yield* Fiber.join(entry.inflight!).pipe(Effect.catchCause(asLoadError(routeId)))
        return { data, source: "network" as const }
      })

    const read = (found: Found, url: URL, formData: FormData | null, force: boolean) =>
      readKey(
        cacheKey(found.route, url),
        found.route.staleMillis,
        found.route.id,
        (signal) => found.route[runLoader]({ params: found.params, url, signal, formData }),
        force,
      )

    // Resources -------------------------------------------------------------

    /** The screen of a route whose data is here. Resources the cache holds are
     * Ready at once, so Back finds them as they were; the rest are Loading. */
    const readyScreen = (found: Found, url: URL, data: unknown, visit: unknown) =>
      Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const effects = found.route.resourcesOf({ data, params: found.params })
        const resources: Record<string, ResourceState<unknown, unknown>> = {}
        const toLoad: Array<{ name: string; force: boolean }> = []
        for (const name of Object.keys(effects)) {
          const held = peek(resourceKey(found.route, url, name), found.route.staleMillis, now)
          resources[name] = held ? { _tag: "Ready", value: held.data } : { _tag: "Loading" }
          if (!held || held.stale) toLoad.push({ name, force: held !== null })
        }
        const screen = {
          _tag: "Ready",
          screenId: nextScreen(),
          href: address(url),
          routeId: found.route.id,
          params: found.params,
          data,
          resources,
          visit,
        } as Screen<Rt> & { _tag: "Ready" }
        // Started once the screen is drawn, for that screen only: another screen
        // interrupts the waiting, never the load, whose result stays in the cache.
        const href = address(url)
        const persistHeld = Effect.sync(() => {
          persistData(found.route, href, data)
          for (const [name, state] of Object.entries(resources)) {
            if (state._tag === "Ready") persistResource(found.route, href, name, state.value)
          }
        })
        const load = Effect.forEach(toLoad, ({ force, name }) =>
          FiberSet.run(
            screenFibers,
            readKey(resourceKey(found.route, url, name), found.route.staleMillis, found.route.id, () => effects[name]!, force)
              .pipe(
                Effect.result,
                Effect.tap((result) =>
                  Effect.sync(() => {
                    if (Result.isSuccess(result)) persistResource(found.route, href, name, result.success.data)
                  })
                ),
                Effect.flatMap((result) =>
                  updateScreen(screen.screenId, (shown) => ({
                    resources: {
                      ...(shown.resources as object),
                      [name]: Result.isSuccess(result)
                        ? { _tag: "Ready", value: result.success.data }
                        : { _tag: "Failed", error: result.failure },
                    },
                  } as Partial<Screen<Rt>>))
                ),
              ),
          ), { discard: true })
        return { screen, start: Effect.andThen(persistHeld, load) }
      })

    const revalidate = (found: Found, url: URL, screenId: number) =>
      read(found, url, null, true).pipe(
        Effect.tap(({ data }) => Effect.sync(() => persistData(found.route, address(url), data))),
        Effect.flatMap(({ data }) =>
          Effect.andThen(
            updateScreen(screenId, () => ({ data } as Partial<Screen<Rt>>)),
            Effect.suspend(() => current.screen.screenId === screenId ? publish({ source: "network" }) : Effect.void),
          )
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      )

    // Visit -----------------------------------------------------------------

    const decodeVisit = (route: AnyRoute, entryState: unknown): unknown => {
      const raw = storedVisit(entryState)
      if (!route.visitSchema || raw === undefined) return null
      return Option.getOrNull(Schema.decodeUnknownOption(route.visitSchema)(raw))
    }

    // Persist ---------------------------------------------------------------

    /** Merges into the router's part of the current entry's state, if that entry
     * is still the one at `href`. */
    const writeOwn = (href: string, patch: (own: OwnState) => OwnState) => {
      if (address(backend.currentUrl()) !== href) return
      const entry = backend.currentState()
      const base = typeof entry === "object" && entry !== null ? entry : {}
      backend.setState({ ...base, [STATE_KEY]: patch(ownState(entry)) })
    }

    const persistData = (route: AnyRoute, href: string, data: unknown) => {
      const schema = route.persistSpec?.data
      if (!schema) return
      const encoded = Schema.encodeUnknownOption(schema)(data)
      if (Option.isSome(encoded)) writeOwn(href, (own) => ({ ...own, data: { href, value: encoded.value } }))
    }

    const persistResource = (route: AnyRoute, href: string, name: string, value: unknown) => {
      const schema = route.persistSpec?.resources?.[name]
      if (!schema) return
      const encoded = Schema.encodeUnknownOption(schema)(value)
      if (Option.isSome(encoded)) {
        writeOwn(href, (own) => ({ ...own, resources: { ...own.resources, [name]: encoded.value } }))
      }
    }

    /** Puts what the entry holds into the cache as already stale, so it is drawn at
     * once and loaded again behind it. Only where the cache has nothing newer. */
    const seedFromEntry = (found: Found, url: URL, entryState: unknown): boolean => {
      const spec = found.route.persistSpec
      const own = ownState(entryState)
      const href = address(url)
      if (!spec || own.data?.href !== href) return false
      const key = cacheKey(found.route, url)
      if (cache.get(key)?.value) return false
      const data = Schema.decodeUnknownOption(spec.data)(own.data.value)
      if (Option.isNone(data)) return false
      cache.set(key, { inflight: null, value: { data: data.value, at: 0 } })
      for (const [name, schema] of Object.entries(spec.resources ?? {})) {
        const raw = own.resources?.[name]
        if (!schema || raw === undefined) continue
        const value = Schema.decodeUnknownOption(schema)(raw)
        const resource = resourceKey(found.route, url, name)
        if (Option.isSome(value) && !cache.get(resource)?.value) {
          cache.set(resource, { inflight: null, value: { data: value.value, at: 0 } })
        }
      }
      return true
    }

    // Drawing ---------------------------------------------------------------

    const draw = (patch: Partial<RouterState<Rt>>, request: NavigationRequest | null) =>
      Effect.gen(function*() {
        yield* FiberSet.clear(screenFibers)
        const from = routes.find((route) => route.id === current.screen.routeId)
        const to = routes.find((route) => route.id === patch.screen?.routeId)
        const motions = [from?.exitMotion, to?.enterMotion].filter((motion) => motion !== undefined)
        const canTransition = request !== null && !request.drawnByBrowser && motions.length > 0 &&
          typeof document !== "undefined" && typeof document.startViewTransition === "function" &&
          !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
          patch.screen?.href !== current.screen.href
        if (canTransition) {
          motions.forEach(install)
          const transition = document.startViewTransition({
            types: motions.map((motion) => motion.name),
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

        const commit = (patch: Partial<RouterState<Rt>>, after?: Effect.Effect<unknown>): Decision => ({
          _tag: "Commit",
          render: Effect.gen(function*() {
            yield* draw({ pending: null, linkFailure: null, source: "network", ...patch }, request)
            yield* settle(token, Result.succeed({ _tag: "Committed", href }))
            if (after) yield* after
          }),
        })

        if (!found) return commit({ screen: notFound(url) })
        if (found.invalid) return commit({ screen: invalid(url, found) })

        const route = found.route
        const visit = request.kind === "traverse" || request.kind === "reload" ? decodeVisit(route, request.entryState) : null
        // Back, Forward, a reload and the first screen of a document can draw what the
        // entry kept, and load it again behind it.
        const fromEntry = !request.deferred && seedFromEntry(found, url, request.entryState)
        const swr = !request.deferred && route.persistSpec !== undefined && cache.get(cacheKey(route, url))?.value
        const force = (request.kind === "reload" && !swr) || request.formData !== null
        const failed = (error: LoadError<ErrorOf<Rt>>): Screen<Rt> =>
          ({ _tag: "Failed", screenId: nextScreen(), href, routeId: route.id, params: found.params, error }) as Screen<Rt>

        // An immediate commit moves the URL now and loads in place, unless the
        // cache already has the data. Back, Forward and reload always wait.
        const now = yield* Clock.currentTimeMillis
        if (
          route.commitWhen === "immediate" && request.deferred && !force &&
          !peek(cacheKey(route, url), route.staleMillis, now)
        ) {
          const shown = loading(url, found)
          const loadInPlace = Effect.gen(function*() {
            const loaded = yield* Effect.result(read(found, url, request.formData, false))
            if (current.screen.screenId !== shown.screenId) return
            if (Result.isFailure(loaded)) return yield* publish({ screen: failed(loaded.failure) })
            const ready = yield* readyScreen(found, url, loaded.success.data, visit)
            yield* publish({ screen: ready.screen, source: loaded.success.source })
            yield* ready.start
          })
          return commit({ screen: shown }, FiberSet.run(screenFibers, loadInPlace))
        }

        yield* publish({ pending: { href, key: request.key }, linkFailure: null })
        const loaded = yield* Effect.result(read(found, url, request.formData, force))

        if (Result.isFailure(loaded)) {
          const error = loaded.failure
          const placement = error._tag === "LoadFailed" ? route.placementOf(error.error) : "destination"
          if (request.deferred && placement === "origin") {
            yield* publish({ pending: null, linkFailure: { href, key: request.key, error } })
            yield* settle(token, Result.fail(error))
            return { _tag: "Cancel" } as const
          }
          return commit({ screen: failed(error) })
        }

        const { data } = loaded.success
        const source = fromEntry ? "persisted" as const : loaded.success.source
        const again = source === "stale-cache" || source === "persisted" ||
          (request.kind === "reload" && source === "cache")
        const ready = yield* readyScreen(found, url, data, visit)
        return commit(
          { screen: ready.screen, source },
          Effect.andThen(ready.start, again ? revalidate(found, url, ready.screen.screenId) : Effect.void),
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

    // The first screen of the document. With data its entry kept (a reload, a
    // traversal into a fresh document) that is drawn at once and loaded again
    // behind it, so the router waits for it here: nothing reaches the network.
    // With nothing kept (an address typed or followed from elsewhere) the router
    // starts on the Loading screen, which an outlet draws as the route's
    // loadingView, and the data replaces it when it comes.
    const first = decide({
      url: initialUrl,
      kind: backend.activation(),
      deferred: false,
      formData: null,
      info: {},
      key: null,
      entryState: backend.currentState(),
      drawnByBrowser: false,
    }).pipe(Effect.flatMap((decided) => decided._tag === "Commit" ? decided.render : Effect.void))
    const firstFound = match(routes, initialUrl)
    const keptData = ownState(backend.currentState()).data
    const kept = firstFound !== null && firstFound.invalid === null && firstFound.route.persistSpec !== undefined &&
      keptData?.href === address(initialUrl) &&
      Option.isSome(Schema.decodeUnknownOption(firstFound.route.persistSpec.data)(keptData.value))
    if (kept) yield* first
    else yield* Effect.forkIn(first, scope)

    const router: Router<Rt> = {
      mode: backend.mode,
      routes: options.routes,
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
      setVisit: (route, visit) =>
        Effect.suspend(() => {
          const screen = current.screen
          const schema = route.visitSchema
          if (screen._tag !== "Ready" || screen.routeId !== route.id || !schema) return Effect.void
          const encoded = Schema.encodeUnknownOption(schema)(visit)
          if (Option.isNone(encoded)) return Effect.void
          writeOwn(screen.href, (own) => ({ ...own, visit: encoded.value }))
          return updateScreen(screen.screenId, () => ({ visit } as Partial<Screen<Rt>>))
        }),
      forScreen: (effect) => FiberSet.run(screenFibers, effect) as never,
    }
    return router
  })

export const Router = { make }
