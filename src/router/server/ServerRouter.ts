import { Array as Arr, Boolean as Bool, Cause, Context, Deferred, Duration, Effect, Exit, Fiber, Layer, Match, MutableRef, Option, Predicate, Result, Schema, Scope, Stream } from "effect"
import { selectedRenderer } from "../renderer/defaults"
import { viewScope } from "../renderer/ViewRenderer"
import type { RegionWriter, ServerViewInput, ServerViewTarget, ViewRendererShape } from "../renderer/ViewRenderer"
import type { View, ViewTools, Views } from "../web/View"
import { splitShell, type DocumentParts } from "./Shell"
import { LoadDefect, LoadFailed, RouteNotFound } from "../core/errors"
import { Router, Screen } from "../core/Router"
import type { FailedScreen, LayoutScreen, ReadyScreen, RouterState } from "../core/Router"
import type { RouteId } from "../core/Ids"
import { CurrentTree, isDecoded, matchChain, runGuards } from "../core/Route"
import type { AnyRoute, DecodedMatch, MountedRoute, ResourceState, RouteTree } from "../core/Route"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { LateEntry, ServerPayload, ShippedEntry } from "../core/ServerPayload"
import { LATE_QUEUE, lateQueueScript, PAYLOAD_ID } from "../web/Transport"
import { SessionIdentity } from "../core/Session"
import * as Query from "../core/Query"
import { isRouteQuery } from "../core/RouteQuery"
import type { AnyRouteQuery } from "../core/RouteQuery"
export { LateEntry, PAYLOAD_ID, ServerPayload, ShippedEntry }
import { unsafeCoerce } from "../core/coerce"
import type { InvalidRoutes, LoadError } from "../core/errors"
import { appServices } from "../core/services"
import { holdsRedacted } from "../core/redacted"
import * as Navigation from "../navigation/Navigation"
import * as Memory from "../navigation/Memory"
import * as defaults from "../web/defaults"
import { Dom } from "../web/Dom"
import { Outlet } from "../web/Outlet"
import type { OutletOptions } from "../web/Outlet"
import { tableOf } from "../web/Definition"
import type { Definition } from "../web/Definition"
import type { InvalidPages } from "../web/Page"

/**
 * A document provided by an optional adapter for imperative views. A view renderer
 * with a server implementation can supply HTML directly.
 */
export interface ServerDom {
  readonly document: Document
}

/** The document shell, optional DOM adapter and HTTP response settings. */
export interface HandlerOptions<Routes extends AnyRoute> {
  /** Response headers. Personalized documents are private and uncached by default. */
  readonly headers?: (request: Request) => HeadersInit
  /** Put <!--router-view--> inside the outlet and <!--router-tail--> before the closing body
   * to insert HTML from the selected view renderer into this document. */
  readonly template: string
  /** That element, by selector. Defaults to `#view`. */
  readonly root?: string
  /** Optional fallback for imperative views and HTML shells without insertion markers. */
  readonly dom?: (html: string) => ServerDom | Promise<ServerDom>
  /** The HTTP status of a screen the server loaded (one of routes that read a query),
   * typed by the routes (a failure's own error), or `undefined` for the default: 200,
   * Failed 500. An address no route has is 404, one that does not decode 400, and
   * one whose data the server does not load 200, before anything loads. */
  readonly status?: (state: RouterState<Routes>) => number | undefined
  /** How long, from the first screen, the response waits for its late entries (60
   * seconds by default). One still loading then is not sent: the document ends, and
   * the client loads it. Twice this, the request's scope (its `requestLayer`
   * included) is closed even if nobody reads or cancels the body. */
  readonly streamTimeout?: Duration.Input
}


const DEFAULT_STREAM_TIMEOUT: Duration.Input = "60 seconds"

/** JSON as it can sit in a `<script>`: what `HtmlServer.serializeState` of effect/ui does. */
const inScript = (json: string): string =>
  json.replace(/[<\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)

/** The payload's JSON, safe in a `<script>`. */
export const serializePayload = (payload: ServerPayload): string =>
  inScript(JSON.stringify(Schema.encodeSync(ServerPayload)(payload)))

/** A late entry's JSON, as safe in a `<script>` as the payload's. */
export const serializeLate = (entry: LateEntry): string =>
  inScript(JSON.stringify(Schema.encodeSync(LateEntry)(entry)))

/** A screen's status when the app says none. */
const statusOf: { readonly [Kind in ServerPayload["screen"]]: number } = {
  NotFound: 404,
  Invalid: 400,
  Failed: 500,
  Loading: 200,
  Ready: 200,
}

/** A guard's refusal: an error of its own is 403, a defect 500. */
const refusalStatus = (cause: Cause.Cause<unknown>) =>
  Bool.match(Cause.hasFails(cause), { onTrue: () => 403, onFalse: () => 500 })

const PRIVATE = { "cache-control": "private, no-store" }
const HTML = { "content-type": "text/html; charset=utf-8" }

/** The headers the app said, and ours for each name it said nothing of. */
const withDefaults = (said: Headers, ours: Readonly<Record<string, string>>) =>
  new Headers([...Object.entries(ours).filter(([name]) => !said.has(name)), ...said])

/** A response made whole, with the app's headers over its own. */
const headed = (response: Response, headers: Headers) => {
  headers.forEach((value, name) => response.headers.set(name, value))
  return response
}

/** An interruption stays one: only what else went wrong is `otherwise`'s. */
const unlessInterrupted = <A, E, R>(otherwise: (cause: Cause.Cause<unknown>) => Effect.Effect<A, E, R>) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<A, E, R> =>
    Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => Effect.interrupt, onFalse: () => otherwise(cause) })

/**
 * A request handler that renders a route's first screen on the server: `(request) =>
 * Effect<Response>`, over the standard `Request`, `Response` and `ReadableStream` alone.
 *
 * Each request gets a router of its own: its history in memory at the request's URL,
 * an empty store, and a renderer that draws at once. The branch's guards run first (a
 * redirect is a 302). The first screen settles (its data and its views' code), and is
 * drawn into the document by the request's view renderer. The entries of the queries
 * it read go with it, for the client to adopt.
 *
 * Its resources that are queries are loaded on the server too, never waited for: the
 * first screen is sent at once, with them pending, and each follows in the same
 * response as it is loaded (a `LateEntry`), for the client to adopt instead of asking
 * for it. A resource that is an Effect of its own is left to the client, and never
 * runs here. The response's body holds the request's scope: when it ends, is
 * cancelled, or the request is aborted, every load still under way is interrupted.
 *
 * A screen whose data is not all a query's (the client could not draw it without the
 * network), or whose views cannot run on the server, is left to the client: the
 * template goes with the payload alone.
 */
/** What the handler builds for each request before its `requestLayer`, which may
 * use them: the request's own history and store, and its scope. Never the caller's. */
type Built = Navigation.Navigation | Store.Store | Scope.Scope


export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, Out, E, In>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes> & {
    /** Acquired per request and released after the entire response body, including streamed queries. */
    readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  },
): (request: Request) => Effect.Effect<Response, never, Exclude<Reads | PR | SessionIdentity, Out | Built> | Exclude<In, Built>>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes>,
): (request: Request) => Effect.Effect<Response, never, Reads | SessionIdentity | Exclude<PR, Built>>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, Out, E, In>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes> & { readonly requestLayer?: (request: Request) => Layer.Layer<Out, E, In> },
) {
  return (request: Request) => Effect.gen(function*() {
    const scope = yield* Scope.make()
    // The router of the render, in a scope of its own: closing the request stops it,
    // so nothing makes it load again (a key made old in a finalizer) while the
    // request's services go.
    const routerScope = yield* Scope.fork(scope)
    // The loads under way in the request's store use what its guards and its
    // `requestLayer` gave. Closing the request, once, whatever says so first (the body
    // ending or cancelled, an abort, the backstop, an error), stops the router and
    // ends those loads at the same time: what the router follows (a session's
    // identity, a guard run again) may be waiting on one of them, and would wait for
    // ever for the other. Then it ends whatever load started meanwhile (interrupted,
    // and awaited, finalizers included, also those another load replaced or a
    // finalizer started), and releases the services, in the order they were
    // acquired: the guards', the `requestLayer`'s, and the store last, still there for
    // their own finalizers; this last also if what came before failed. A second
    // signal waits for it, and gets how it ended, a failure included.
    const loads = MutableRef.make<Effect.Effect<void>>(Effect.void)
    const endLoads = Effect.suspend(() => MutableRef.get(loads))
    const drain = Effect.all([
      Effect.exit(Scope.close(routerScope, Exit.void)),
      Effect.exit(endLoads),
    ], { concurrency: "unbounded" }).pipe(Effect.flatMap(Exit.asVoidAll), Effect.ensuring(endLoads))
    const closing = MutableRef.make(Option.none<Deferred.Deferred<void>>())
    const close = (exit: Exit.Exit<unknown, unknown>) =>
      Effect.uninterruptible(Effect.flatMap(Deferred.make<void>(), (mine) =>
        Option.match(MutableRef.getAndSet(closing, Option.some(Option.getOrElse(MutableRef.get(closing), () => mine))), {
          onSome: (first) => Deferred.await(first),
          onNone: () => Effect.onExit(
            Effect.ensuring(drain, Scope.close(scope, exit)),
            (result) => Effect.asVoid(Deferred.done(mine, result)),
          ),
        })))
    const prepare = Effect.gen(function*() {
      // A child MemoMap can reuse its parent's Store. Private layers need a new root.
      const memo = yield* Layer.makeMemoMap
      const privateLayers = Layer.mergeAll(Memory.layerMemory(request.url), Store.layerMemory)
      // The request's own store and history, built first: what its `requestLayer` is
      // built over, and so released last, after the services it gave.
      const local = yield* Layer.buildWithMemoMap(privateLayers, memo, scope)
      const store = Context.get(local, Store.Store)
      MutableRef.set(loads, store.interruptLoads)
      const reply = respond(app, options, request, routerScope)
      return yield* Option.match(Option.fromNullishOr(options.requestLayer), {
        onNone: () => Effect.provide(reply, local),
        onSome: (layer) => Effect.flatMap(
          Layer.buildWithMemoMap(layer(request), memo, scope).pipe(
            Effect.provide(local),
            // Released after what the guards gave, and after the loads their finalizers
            // started and did not wait for: those use these services too.
            Effect.tap(() => Scope.addFinalizer(scope, store.interruptLoads)),
          ),
          (services) => Effect.provide(reply, Context.merge(services, local)),
        ),
      })
    }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(CurrentRequest, request))

    // Keep cleanup outside the mask so a pending interruption during response setup
    // still closes the scope before the handler hands the response to its caller.
    return yield* Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
      yield* Effect.when(Effect.interrupt, Effect.sync(() => request.signal.aborted))
      // A guard can be lending its services to a store-owned load. Keep a handle to
      // preparation so either interruption can stop the reader and its load together.
      const preparation = yield* Effect.forkChild(prepare)
      const reply = yield* restore(Effect.raceFirst(
        Fiber.join(preparation),
        Effect.andThen(aborted(request.signal), Effect.interrupt),
      )).pipe(Effect.onInterrupt(() => Effect.all([
        Effect.exit(Fiber.interrupt(preparation)),
        Effect.exit(drain),
      ], { concurrency: "unbounded" }).pipe(Effect.flatMap(Exit.asVoidAll))))
      const said = new Headers(options.headers?.(request))
      return yield* Match.value(reply).pipe(
        Match.tag("Done", ({ response }) =>
          Effect.as(close(Exit.void), headed(response, withDefaults(said, PRIVATE)))),
        Match.tag("Streamed", (streamed) => Effect.gen(function*() {
          const body = Stream.make(streamed.first).pipe(
            Stream.concat(streamed.late),
            Stream.concat(Stream.make(streamed.last)),
            Stream.encodeText,
            Stream.onExit(close),
          )
          const readable = Stream.toReadableStreamWith(body, yield* Effect.context<never>(), { signal: request.signal })
          // The backstop: a body nobody reads, cancels or aborts (a response dropped by a
          // middleware, say) would hold the request's scope forever. Armed now, not at the
          // first read. Outside the scope it closes, so closing it never waits on itself.
          const lifetime = Duration.times(Duration.fromInputUnsafe(options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT), 2)
          const backstop = yield* Effect.forkDetach(
            Effect.andThen(
              Effect.sleep(lifetime),
              Effect.uninterruptible(Effect.andThen(
                Effect.logWarning("A streamed response outlived its lifetime; its request scope is closed."),
                close(Exit.interrupt()),
              )),
            ),
            { uninterruptible: false },
          )
          yield* Scope.addFinalizer(scope, Effect.sync(() => backstop.interruptUnsafe()))
          return new Response(readable, { status: streamed.status, headers: withDefaults(said, { ...PRIVATE, ...HTML }) })
        })),
        Match.exhaustive,
      )
    })).pipe(Effect.onError((cause) => close(Exit.failCause(cause))))
  }).pipe(
    Effect.catchCause(unlessInterrupted((cause) =>
      Effect.as(
        Effect.logError("The server could not render the page.", cause),
        new Response("Internal Server Error", { status: 500, headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" } }),
      ))),
  )
}

/** The current HTTP request, available to guards and loaders during server rendering. */
export const CurrentRequest = Context.Reference<Request | undefined>("effect-router/ServerRequest", { defaultValue: () => undefined })

/** Once the request is aborted: at once if it already was. */
const aborted = (signal: AbortSignal) => Effect.callback<void>((resume) => {
  const abort = () => resume(Effect.void)
  if (signal.aborted) return abort()
  signal.addEventListener("abort", abort, { once: true })
  return Effect.sync(() => signal.removeEventListener("abort", abort))
})

/** A response made whole, or a first screen whose late entries follow it. */
type Reply =
  | { readonly _tag: "Done"; readonly response: Response }
  | {
    readonly _tag: "Streamed"
    readonly status: number
    /** The document up to the end of its body. */
    readonly first: string
    /** Each late entry's scripts, as it is loaded. */
    readonly late: Stream.Stream<string>
    /** The end of the queue, and of the document. */
    readonly last: string
  }

const done = (response: Response): Reply => ({ _tag: "Done", response })

/** A level of the branch, its address decoded. */
type Level = DecodedMatch

/** A level whose data is a query's entry: the only kind the server loads and ships. */
interface Queried {
  readonly at: Level
  readonly query: AnyRouteQuery
}

/** A resource of the first screen that the server loads: a query's entry. */
interface Pending {
  readonly bindings: ReadonlyArray<{ readonly routeId: RouteId; readonly name: string }>
  readonly key: string
  readonly query: AnyRouteQuery
  readonly context: Context.Context<never>
  /** Its load, if the router started it as soon as its route's data was here: its
   * answer is the one shipped, failure included, never loaded again. */
  readonly started: Option.Option<Effect.Effect<Store.CacheRead, typeof LoadError.Type>>
}

type ResourceStates = Record<string, ResourceState<unknown, unknown>>
type RouteRegion = RegionWriter & { readonly routeId: RouteId }

/** A first screen's resource snapshots and pending queries. */
interface Beyond {
  readonly resources?: ReadonlyMap<RouteId, ResourceStates>
  readonly entries: ReadonlyArray<ShippedEntry>
  readonly pending: ReadonlyArray<Pending>
  readonly drawable: boolean
}

const nothingMore: Effect.Effect<Beyond> = Effect.succeed({ entries: [], pending: [], drawable: false })

const sameKey = (a: { readonly key: string }, b: { readonly key: string }) => a.key === b.key

/** No time left: an entry that says what happened, and is never drawn as fresh. */
const SPENT: Store.Lifetime = { freshFor: 0, usableFor: 0 }

/** Whether a query's schemas hold a `Schema.Redacted`: one that does never leaves the
 * server, and the client loads it. */
const secret = (query: AnyRouteQuery) => {
  const { args, error, success } = query.source.definition
  return [args, success, error].some(holdsRedacted)
}

/** What a handler already said holds a `Schema.Redacted`: said once each. */
const saidFor = new WeakMap<object, Set<string>>()

const tellRedacted = (handler: object, queries: ReadonlyArray<AnyRouteQuery>) => Effect.suspend(() => {
  const said = saidFor.get(handler) ?? new Set<string>()
  saidFor.set(handler, said)
  const news = Arr.dedupe(queries.map((query) => query.source.definition.name)).filter((name) => !said.has(name))
  news.forEach((name) => said.add(name))
  return Effect.forEach(news, (name) =>
    Effect.logWarning(`The query ${name} holds a Schema.Redacted: it is never shipped from the server, and the client loads it.`), { discard: true })
})

/** A query's value as the entry's result, encoded with its JSON codec. None if it does not encode. */
const successOf = (query: AnyRouteQuery, data: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.option(Effect.map(
    Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(data),
    (value): ShippedEntry["result"] => ({ _tag: "Success", value }),
  ))

/** An error a query declares, as the entry's result, encoded with its `error`. None if it does not encode. */
const failureOf = (query: AnyRouteQuery, error: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.option(Effect.map(
    Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.error))(error),
    (encoded): ShippedEntry["result"] => ({ _tag: "Failure", error: encoded }),
  ))

const entryOf = (
  key: string, query: AnyRouteQuery, lifetime: Store.Lifetime, result: ShippedEntry["result"], builtFrom: ReadonlyArray<string>,
): ShippedEntry => ({
  key,
  query: query.source.definition.name,
  lifetime,
  result,
  ...Arr.match(builtFrom, { onEmpty: () => ({}), onNonEmpty: (builtFrom) => ({ builtFrom }) }),
})

/** The entry the store holds under a key, as it goes to the client: encoded with its
 * query's JSON codec, with the time it may still be used. None for one the store does
 * not hold, or whose value does not encode. */
const shipped = (store: Store.StoreShape, key: string, query: AnyRouteQuery) =>
  Effect.gen(function*() {
    const held = store.peek(key)
    const lifetime = yield* store.lifetime(key)
    return yield* Option.match(Option.all({ held, lifetime }), {
      onNone: () => Effect.succeedNone,
      onSome: ({ held, lifetime }) => Effect.gen(function*() {
        const result = yield* successOf(query, held.data)
        const builtFrom = yield* store.dependencies(key)
        return Option.map(result, (result) => ({ entry: entryOf(key, query, lifetime, result, builtFrom), data: held.data }))
      }),
    })
  })

type ScreenFields<S> = S extends unknown ? Omit<S, "screenId" | "href"> : never
type DocumentScreen = ScreenFields<typeof Screen.Type>

const loadingResources = (part: LayoutScreen): ResourceStates =>
  Object.fromEntries(Object.keys(part.resources).map((name) => [name, { _tag: "Loading" }]))

/** Compose the same page, frame and outer layouts that the browser mounts. Only
 * the resource states whose query values can ship are visible to the renderer. */
const writeScreen = Effect.fnUntraced(function*(
  renderer: ViewRendererShape,
  screen: DocumentScreen, views: Views<AnyRoute>, fallbacks: OutletOptions,
  tools: Pick<ViewTools, "href" | "url">, render: string,
  resources?: ReadonlyMap<RouteId, ResourceStates>,
) {
  const regions: RouteRegion[] = []
  const draw = Effect.fnUntraced(function*(
    view: View<never> | undefined, kind: "page" | "layout" | "frame", routeId: RouteId | null,
    props: Omit<ServerViewInput, "url" | "href">, slots?: ServerViewTarget["slots"],
  ) {
    if (!view || !renderer.render) return undefined
    const result = yield* renderer.render(view, { ...tools, ...props }, { render, scope: viewScope(kind, routeId), slots })
    if (!result) return undefined
    if (routeId !== null && result.regions) {
      for (const region of result.regions) regions.push({ ...region, routeId })
    }
    return result.html
  })
  const ready = (part: LayoutScreen, kind: "page" | "layout", slots?: { outlet: string }) => {
    const view = Option.getOrUndefined(Option.flatMap(views.of(part.routeId), (drawn) => drawn.ready.now()))
    return draw(view, kind, part.routeId, {
      params: part.params, search: part.search, data: part.data, dataKey: Store.key(part.key),
      resources: resources?.get(part.routeId) ?? loadingResources(part),
    }, slots)
  }
  const drawn = screen.routeId === null ? undefined : Option.getOrUndefined(views.of(screen.routeId))
  const optional = (slot: "loading" | "error" | "frame") => {
    const selected = drawn?.[slot]
    return selected?._tag === "Some" ? Option.getOrUndefined<View<never>>(selected.value.now()) : undefined
  }
  let html: string | undefined
  switch (screen._tag) {
    case "NotFound":
      html = yield* draw(fallbacks.notFound, "page", null, { error: screen.error })
      break
    case "Invalid":
    case "Failed": {
      const own = screen.error._tag !== "ViewUnavailable" ? optional("error") : undefined
      html = yield* draw(own ?? fallbacks.errorView, "page", screen.routeId, {
        error: screen.error._tag === "LoadDefect" ? LoadDefect.fromServer(screen.routeId) : screen.error,
        retry: screen._tag === "Invalid" ? null : () => {},
      })
      break
    }
    case "Loading":
      html = yield* draw(optional("loading") ?? fallbacks.loadingView, "page", screen.routeId, {
        params: screen.params, search: screen.search,
      })
      break
    case "Ready":
      html = yield* ready(screen, "page")
      break
  }
  if (html === undefined) return undefined
  if (screen._tag !== "Invalid" && screen._tag !== "NotFound") {
    const frame = optional("frame")
    if (frame) html = yield* draw(frame, "frame", screen.routeId, { params: screen.params, search: screen.search }, { frame: html })
  }
  if (screen._tag === "Ready" || screen._tag === "Failed") {
    for (const layout of screen.layouts.toReversed()) {
      if (html === undefined) return undefined
      html = yield* ready(layout, "layout", { outlet: html })
    }
  }
  return html === undefined ? undefined : { html, regions }
})

/**
 * The page for a request, run in the request's scope, with its history and its store.
 * One decision a step, each ending the reply or handing on to the next: no route has
 * the address (404); its address does not decode (400); a guard leads elsewhere (302)
 * or refuses (403, 500); its data is not all a query's (the client loads it); and
 * otherwise the screen is loaded and drawn here.
 */
const respond = <Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes>,
  request: Request,
  routerScope: Scope.Scope,
): Effect.Effect<Reply, InvalidPages | InvalidRoutes, Reads | PR | SessionIdentity | Store.Store | Navigation.Navigation | Scope.Scope> =>
  Effect.gen(function*() {
    const url = new URL(request.url)
    const render = crypto.randomUUID()
    // The session the request is for, as the app provides it (`Session.fixed`, say): its
    // `requestLayer`'s, before the caller's.
    const identity = yield* (yield* SessionIdentity).current
    // The app's pages, made now, in the request's scope and with its services: a table
    // of this request's own.
    const views = yield* tableOf(app.tree, yield* app.pages)
    const shell = splitShell(options.template)
    const legacyDom = () => Effect.suspend(() => {
      if (!options.dom) return Effect.die(new Error("SSR needs a marked HTML shell or a server DOM adapter"))
      const result = options.dom(options.template)
      return Predicate.isPromise(result) ? Effect.promise(() => result) : Effect.succeed(result)
    })
    const outletOptions: OutletOptions = {
      notFound: app.screens.notFound ?? defaults.notFound,
      errorView: defaults.errorViewOf(app.screens.error),
      loadingView: app.screens.loading ?? defaults.loadingView,
    }
    const renderer = yield* selectedRenderer
    const drawViews = (screen: DocumentScreen, resources?: ReadonlyMap<RouteId, ResourceStates>) =>
      writeScreen(renderer, screen, views, outletOptions, {
        url, href: unsafeCoerce<ViewTools["href"]>(app.tree.href),
      }, render, resources).pipe(
        Effect.catchCause(unlessInterrupted((cause) =>
          Effect.as(Effect.logWarning("The view could not be drawn on the server.", cause), undefined))),
      )
    /** The client will load its own data. The selected renderer can still draw the initial screen. */
    const clientOnly = (status: number, screen: ServerPayload["screen"], routeId: RouteId | null, initial?: DocumentScreen) => {
      const payload: ServerPayload = {
        href: url.pathname + url.search,
        status,
        screen,
        routeId,
        rendered: false,
        render,
        identity,
        entries: [],
        pending: [],
      }
      if (shell) return Effect.map(initial ? drawViews(initial) : Effect.succeed(undefined), (drawn) =>
        complete(shell(drawn?.html ?? "", serializePayload({ ...payload, rendered: !!drawn }), false), status))
      return Effect.map(legacyDom(), (dom) => complete(legacyDocument(dom, payload), status))
    }
    // Asking a route which query its data is runs nothing.
    const queriedAt = (at: Level): Option.Option<Queried> =>
      Option.map(at.route.queryOf(at.params, url, at.search), (query) => ({ at, query }))
    const keyAt = ({ at }: Queried) => at.route.keyOf(at.params, url, at.search)

    // The branch's guards, before the first byte and before anything loads: a redirect
    // is a 302; a refusal goes to the client, which shows it (403, or 500 for a defect).
    const guarded = Effect.fnUntraced(function*(page: Level, branch: ReadonlyArray<Level>) {
      // Without this fiber's Scope and span, as the router keeps them: a load they are
      // provided to runs in its own scope, under its own span.
      // Its tree too: what a guard's redirect to a route finds its address in.
      const services = Context.add(appServices(yield* Effect.context<Reads>()), CurrentTree, Option.some<RouteTree>(app.tree))
      const given = new Map<MountedRoute, Context.Context<never>>()
      const outcome = yield* runGuards(branch, url, services, undefined, (at, context) => given.set(at.route, context))
      return yield* Match.value(outcome).pipe(
        Match.tag("Redirect", ({ href }) =>
          Effect.succeed(done(new Response(null, { status: 302, headers: { location: new URL(href, url).href } })))),
        Match.tag("Refused", ({ at, cause }) => clientOnly(refusalStatus(cause), "Failed", at.id)),
        Match.tag("Open", () => queried(page, branch, given)),
        Match.exhaustive,
      )
    })

    // Decided from the routes before anything loads: a screen whose data is not all a
    // query's could not be drawn by the client without the network, so the server
    // loads none of it (a load here would be paid and thrown away), and the client
    // loads it once. One whose schema holds a `Schema.Redacted` never leaves the
    // server either: the client draws that screen and loads it.
    const queried = Effect.fnUntraced(function*(
      page: Level, branch: ReadonlyArray<Level>, given: ReadonlyMap<MountedRoute, Context.Context<never>>,
    ) {
      const queries = branch.map(queriedAt)
      const secrets = Arr.getSomes(queries).filter(({ query }) => secret(query))
      yield* tellRedacted(options, secrets.map(({ query }) => query))
      return yield* Option.match(Option.filter(Option.all(queries), () => secrets.length === 0), {
        onNone: () => clientOnly(200, "Loading", page.route.id, { _tag: "Loading", routeId: page.route.id, params: page.params, search: page.search }),
        onSome: (levels) => rendered(levels, given),
      })
    })

    // Every route of the screen reads a query: loaded here, and drawn whether it is
    // Ready or Failed (its error view, with the status the app says).
    const rendered = Effect.fnUntraced(function*(
      branch: ReadonlyArray<Queried>, given: ReadonlyMap<MountedRoute, Context.Context<never>>,
    ) {
      // Draws at once, once the views' code is here: a lazy view loads before the commit.
      const renderer: Renderer.RendererShape = { show: (_, apply) => apply, prepare: views.prepare }
      // The resources that are queries start as soon as their route's data is here,
      // beside a slower layout: whatever is fresh when the screen is drawn goes with it.
      const started = new Map<string, Effect.Effect<Store.CacheRead, typeof LoadError.Type>>()
      // Built for one render, which runs no action: what only the routes' actions use
      // is never read, so the server asks for what reading them needs alone.
      const router = yield* unsafeCoerce<Effect.Effect<Router<Routes>, InvalidRoutes, Store.Store | Navigation.Navigation | SessionIdentity | Scope.Scope | Reads>>(
        Router.make({
          routes: app.tree,
          resources: false,
          initialGuards: given,
          onResourceStarted: (key, answer) => started.set(key, answer),
        }),
      ).pipe(
        Effect.provideService(Renderer.Renderer, renderer),
        // Acquire the router's subscriptions in the render scope.
        Effect.provideService(Scope.Scope, routerScope),
      )
      yield* router.firstScreen
      const state = router.snapshot()
      const screen = state.screen
      if (screen._tag === "Failed" && screen.error._tag === "LoadDefect") {
        yield* Effect.logError("The server could not load route " + screen.routeId, screen.error.cause)
      }
      // The state the router keeps, read typed by the routes it was built with.
      const status = options.status?.(unsafeCoerce<RouterState<Routes>>(state)) ?? statusOf[screen._tag]

      // Only the entries this screen reads, each encoded with its own query's JSON codec
      // and with the time it may still be used: nothing else the store holds goes out.
      const ofBranch = Arr.getSomes(yield* Effect.forEach(
        Arr.dedupeWith(branch.map((level) => ({ key: keyAt(level), query: level.query })), sameKey),
        ({ key, query }) => shipped(router.store, key, query),
      ))

      // A first screen whose load failed: the failure of the level that failed goes with it, so
      // the client draws the same error view without asking again. An error its query
      // declares, encoded with that query's `error`; a defect, as a bare marker.
      const failure = (failed: typeof FailedScreen.Type): Effect.Effect<Option.Option<ShippedEntry>> =>
        Option.match(Arr.findFirst(branch, ({ at }) => at.route.id === failed.routeId), {
          onNone: () => Effect.succeedNone,
          onSome: (level) => Effect.map(
            Match.value(failed.error).pipe(
              Match.tag("LoadFailed", ({ error }) => failureOf(level.query, error)),
              Match.tag("LoadDefect", () => Effect.succeedSome<ShippedEntry["result"]>({ _tag: "Defect" })),
              // Views the server could not have: nothing of the data failed, so nothing goes.
              Match.tag("ViewUnavailable", () => Effect.succeedNone),
              Match.exhaustive,
            ),
            Option.map((result) => entryOf(keyAt(level), level.query, SPENT, result, [])),
          ),
        })

      // A Ready screen's resources that are queries: shipped now if the store holds them
      // fresh, or loaded here and sent later. A resource that is an Effect is the client's.
      const resources = Effect.fnUntraced(function*(ready: typeof ReadyScreen.Type): Effect.fn.Return<Beyond> {
        const data = [...ready.layouts.map((layout) => layout.data), ready.data]
        const asked = Arr.zip(branch, data).flatMap(([{ at }, data]) =>
          Object.entries(at.route.resourcesOf({ data, params: at.params, search: at.search }))
            .flatMap(([name, query]) => isRouteQuery(query) ? [{ at, name, query }] : []))
        const queries = asked.map(({ query }) => query)
        yield* tellRedacted(options, queries.filter(secret))
        const open = asked.filter(({ query }) => !secret(query))
        // One whose arguments name no entry is left to the client.
        const keyed = Arr.getSomes(yield* Effect.forEach(open, (one) =>
          Effect.option(Effect.map(Query.entryKey(one.query.source.definition, one.query.args), (key) => ({ ...one, key })))))
        const withBranch = new Set(ofBranch.map(({ entry }) => entry.key))
        const news = Arr.dedupeWith(keyed, sameKey).filter(({ key }) => !withBranch.has(key))
        const isFresh = ({ key }: { readonly key: string }) => Option.exists(router.store.peek(key), (held) => !held.stale)
        const fresh = news.filter(isFresh)
        const freshKeys = new Set(fresh.map(({ key }) => key))
        const late = news.filter(({ key }) => !freshKeys.has(key))
        const entries = Arr.getSomes(yield* Effect.forEach(fresh, ({ key, query }) => shipped(router.store, key, query)))
        // Use the same eligible snapshot for the initial HTML and payload. An early
        // read can finish between firstScreen and serialization, or fail its codec.
        const included = new Map([...ofBranch, ...entries].map(({ entry, data }) => [entry.key, data]))
        const resourceStates = new Map([...ready.layouts, ready].map((level) => [level.routeId, loadingResources(level)]))
        for (const { at, name, key } of keyed) {
          if (included.has(key)) resourceStates.get(at.route.id)![name] = { _tag: "Ready", value: included.get(key) }
        }
        const pending = late.map(({ at, key, query }): Pending => ({
          bindings: keyed.filter((binding) => binding.key === key).map(({ at, name }) => ({ routeId: at.route.id, name })),
          key,
          query,
          // What its route's guards gave: they passed, or there would be no screen.
          context: Option.getOrElse(Option.fromNullishOr(given.get(at.route)), () => Context.empty()),
          started: Option.fromNullishOr(started.get(key)),
        }))
        return { entries: entries.map(({ entry }) => entry), pending, drawable: true, resources: resourceStates }
      })

      const beyond = yield* Screen.match({
        Ready: resources,
        Failed: (failed) => Effect.map(failure(failed), (entry): Beyond => ({ entries: Option.toArray(entry), pending: [], drawable: true })),
        Loading: () => nothingMore,
        Invalid: () => nothingMore,
        NotFound: () => nothingMore,
      })(screen)

      const payload: ServerPayload = {
        render,
        identity,
        href: screen.href,
        status,
        screen: screen._tag,
        routeId: screen.routeId,
        rendered: false,
        entries: [...ofBranch.map(({ entry }) => entry), ...beyond.entries],
        pending: beyond.pending.map(({ key, query }) => ({ key, query: query.source.definition.name })),
      }
      let parts: DocumentParts
      const drawn = shell && beyond.drawable ? yield* drawViews(screen, beyond.resources) : undefined
      const regions = drawn?.regions ?? []
      if (shell && drawn) {
        parts = shell(drawn.html, serializePayload({ ...payload, rendered: true }), beyond.pending.length > 0, regions.length > 0)
      } else if (shell && !options.dom) {
        parts = shell("", serializePayload(payload), beyond.pending.length > 0)
      } else {
        const dom = yield* legacyDom()
        const root = Option.fromNullishOr(dom.document.querySelector<HTMLElement>(options.root ?? "#view"))
        // Drawn and read in one go, the outlet mounted in a scope of its own: its unmount
        // empties the element, so the HTML is read before. The views draw with this
        // request's own document (`ViewTools.document`), never the global scope's, so
        // requests drawn at once never share one. A view that throws is a defect, and the
        // client draws that screen instead.
        const draw = (into: HTMLElement) =>
          Effect.scoped(Effect.map(
            Outlet.mount(router, into, views, outletOptions),
            () => into.innerHTML,
          )).pipe(Effect.provide(Dom.layer({ document: dom.document, base: () => url })))
        const html = yield* Option.match(Option.filter(root, () => beyond.drawable), {
          onNone: () => Effect.succeedNone,
          onSome: (into) => Effect.matchCauseEffect(draw(into), {
            onSuccess: (html) => Effect.succeedSome(html),
            onFailure: (cause) => Effect.as(
              Effect.logWarning("The screen could not be drawn on the server; the client draws it.", cause),
              Option.none<string>(),
            ),
          }),
        })
        for (const into of Option.toArray(root)) into.innerHTML = Option.getOrElse(html, () => "")
        parts = legacyDocument(dom, { ...payload, rendered: Option.isSome(html) })
      }
      return beyond.pending.length === 0
        ? complete(parts, status)
        : yield* streaming(parts, payload, beyond.pending, regions, router.store, options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT)
    })

    const found = yield* matchChain(app.tree.mounted, url)
    return yield* Option.match(found, {
      onNone: () => clientOnly(404, "NotFound", null, { _tag: "NotFound", routeId: null, error: new RouteNotFound({ href: url.pathname + url.search }) }),
      // Its address is decoded, which runs no loader, for its status.
      onSome: ({ page, layouts }) => isDecoded(page)
        ? guarded(page, [...layouts, page])
        : clientOnly(400, "Invalid", page.route.id, { _tag: "Invalid", routeId: page.route.id, error: page.error }),
    })
  })

/** The first screen now, and each entry still loading after it, in the same response. */
const streaming = Effect.fnUntraced(function*(
  document: DocumentParts, payload: ServerPayload, pending: ReadonlyArray<Pending>,
  regions: ReadonlyArray<RouteRegion>, store: Store.StoreShape, timeout: Duration.Input,
): Effect.fn.Return<Reply, never, Scope.Scope> {
  // Started now, in the request's scope: not when the client reads that far. Each is
  // sent as it ends, in the order they end.
  const requestScope = yield* Scope.Scope
  const loads = yield* Effect.forEach(pending, (one) => {
    const targets = regions.filter((region) =>
      one.bindings.some(({ routeId, name }) => region.routeId === routeId && region.name === name))
    return Effect.forkIn(lateEntry(one, payload.render, payload.identity, store, targets), requestScope)
  })
  // The stream's deadline, from now: whether or not anyone reads yet. An entry still
  // loading then is left to the client; the load ends with the request's scope, once
  // the document has ended.
  const expired = yield* Deferred.make<void>()
  yield* Effect.forkIn(Effect.andThen(Effect.sleep(timeout), Deferred.succeed(expired, undefined)), requestScope)
  const outlived = Effect.as(
    Effect.andThen(Deferred.await(expired), Effect.logWarning("A streamed query outlived streamTimeout; the client loads it.")),
    Option.none<string>(),
  )
  const late = Stream.fromIterable(loads).pipe(
    Stream.mapEffect((fiber) => Effect.raceFirst(settled(fiber), outlived), { concurrency: "unbounded", unordered: true }),
    Stream.map(Option.toArray),
    Stream.flattenIterable,
  )
  return {
    _tag: "Streamed",
    status: payload.status,
    first: document.first,
    late,
    last: `<script>self.${LATE_QUEUE}.end()</script>${document.last}`,
  }
})

/** How one late entry ended, without its interruption: one interrupted on its own is
 * left to the client, as one that failed, and the response goes on with the others.
 * The request's own end still ends them all, with the stream that reads them. */
const settled = (fiber: Fiber.Fiber<Option.Option<string>>) =>
  Effect.map(Fiber.await(fiber), Exit.match({
    onSuccess: (script) => script,
    onFailure: () => Option.none<string>(),
  }))

const escapeAttribute = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/**
 * One late entry, loaded through the request's store, as the scripts that hand it to
 * the page's queue: its result encoded with its query's JSON codecs, success or typed
 * error, with the time it may still be used. None for a defect, or a value that does
 * not encode: the client loads it, once the response has ended.
 */
const lateEntry = (
  pending: Pending, render: string, identity: string, store: Store.StoreShape, regions: ReadonlyArray<RouteRegion>,
): Effect.Effect<Option.Option<string>> =>
  Effect.gen(function*() {
    const { key, query } = pending
    const definition = query.source.definition
    const fetcher = yield* unsafeCoerce<Effect.Effect<Query.Fetcher<unknown, unknown, unknown>>>(query.source.fetcher)
    const read = yield* Effect.exit(Option.match(pending.started, {
      onSome: (started) => started.pipe(Effect.catchTags({
        LoadFailed: (failure) => Effect.fail(failure.error),
        LoadDefect: (defect) => Effect.failCause(defect.cause),
      })),
      onNone: () => Query.read(definition, query.args, fetcher),
    }))
    // None for what nobody may keep (`no-store`), or a value its codec does not encode.
    // A defect or an interruption is the cause's own, told below.
    type Answer = { readonly result: ShippedEntry["result"]; readonly state: (routeId: RouteId) => ResourceState<unknown, unknown> }
    const result = yield* Exit.match(read, {
      onSuccess: (answer) => Bool.match(answer.keep, {
        onTrue: () => Effect.map(successOf(query, answer.data), Option.map((result): Answer => ({ result, state: () => ({ _tag: "Ready", value: answer.data }) }))),
        onFalse: () => Effect.succeedNone,
      }),
      onFailure: (cause) => Option.match(Result.getSuccess(Cause.findError(cause)), {
        onSome: (error) => Effect.map(failureOf(query, error), Option.map((result): Answer => ({
          result, state: (routeId) => ({ _tag: "Failed", error: new LoadFailed({ routeId, error }) }),
        }))),
        onNone: () => Effect.failCause(cause),
      }),
    })
    return yield* Option.match(result, {
      onNone: () => Effect.succeedNone,
      onSome: ({ result, state }) => Effect.gen(function*() {
        const lifetime = Option.getOrElse(yield* store.lifetime(key), () => SPENT)
        const builtFrom = yield* store.dependencies(key)
        const entry: LateEntry = { render, identity, entry: entryOf(key, query, lifetime, result, builtFrom) }
        const patches = yield* Effect.forEach(regions, (region) =>
          Effect.try(() => {
            const value = state(region.routeId)
            return `<template data-router-patch="${escapeAttribute(region.id)}" data-router-render="${render}" data-router-state="${value._tag}">${region.html(value)}</template>` +
              `<script>self.${LATE_QUEUE}.patch(document.currentScript.previousElementSibling)</script>`
          }).pipe(
            Effect.catch((error) => Effect.as(Effect.logWarning("A streamed region could not be drawn; the client draws it.", error), "")),
          ))
        return Option.some(
          patches.join("") + `<script type="application/json" data-router-late>${serializeLate(entry)}</script>` +
            `<script>self.${LATE_QUEUE}.take(document.currentScript)</script>`,
        )
      }),
    })
  }).pipe(
    Effect.provide(pending.context),
    Effect.provideService(Store.Store, store),
    Effect.catchCause(unlessInterrupted((cause) =>
      Effect.as(Effect.logWarning("A streamed query could not be shipped.", cause), Option.none<string>()))),
  )

/** An imperative view has already drawn into its server document. */
const legacyDocument = (dom: ServerDom, payload: ServerPayload): DocumentParts => {
  if (payload.pending.length) {
    const queue = dom.document.createElement("script")
    queue.textContent = lateQueueScript
    dom.document.body.prepend(queue)
  }
  const script = dom.document.createElement("script")
  script.type = "application/json"
  script.id = PAYLOAD_ID
  script.textContent = serializePayload(payload)
  dom.document.body.append(script)
  const whole = `<!doctype html>\n${dom.document.documentElement.outerHTML}`
  const end = whole.lastIndexOf("</body>")
  return { first: whole.slice(0, end), last: whole.slice(end) }
}

const complete = (parts: DocumentParts, status: number) =>
  done(new Response(parts.first + parts.last, { status, headers: HTML }))

export const ServerRouter = { handler, CurrentRequest }
