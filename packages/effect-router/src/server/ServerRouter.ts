import { Array as Arr, Boolean as Bool, Cause, Context, Data, Deferred, Duration, Effect, Exit, Fiber, Layer, Match, MutableHashSet, MutableRef, Option, Result, Schema, Scope, Stream } from "effect"
import { escapeAttribute, inScript } from "../renderer/Html"
import { RenderId, viewScope } from "../renderer/Markers"
import type { ViewKind } from "../renderer/Markers"
import { ViewRenderer } from "../renderer/ViewRenderer"
import type { RegionWriter, ServerViewInput, ServerViewTarget, ViewRendererShape } from "../renderer/ViewRenderer"
import { noSlots } from "../renderer/template/Template"
import type { DrawnRoute, Slot, View, ViewTools, Views } from "../web/View"
import * as Shell from "./Shell"
import { DocumentShell } from "./Shell"
import type { DocumentParts } from "./Shell"
import { LoadDefect, LoadFailed, RouteNotFound } from "../core/errors"
import { Router } from "../core/Router"
import { Screen } from "../core/router/State"
import type { LevelRead } from "../core/Router"
import type { FailedScreen, LayoutScreen, ReadyScreen, RouterState } from "../core/router/State"
import type { RouteId, ScreenId } from "../core/Ids"
import { CurrentTree, matchChain, runGuards } from "../core/Route"
import type { AnyRoute, DecodedMatch, MountedRoute, ResourceState, RouteTree } from "../core/Route"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { InitialDatum, LateEntry, ServerPayload, ShippedEntry } from "../core/ServerPayload"
import { LATE_QUEUE, PAYLOAD_ID } from "../web/Transport"
import { SessionIdentity } from "../core/Session"
import * as Query from "../core/Query"
import { isRouteQuery } from "../core/RouteQuery"
import type { AnyRouteQuery } from "../core/RouteQuery"
export { InitialDatum, LateEntry, PAYLOAD_ID, ServerPayload, ShippedEntry }
import { unsafeCoerce } from "../core/coerce"
import type { InvalidRoutes, LoadError } from "../core/errors"
import { appServices } from "../core/services"
import { holdsRedacted } from "../core/redacted"
import * as Navigation from "../navigation/Navigation"
import * as Memory from "../navigation/Memory"
import * as defaults from "../web/defaults"
import { Dom } from "../web/Dom"
import { Outlet } from "../web/Outlet"
import type { Fallbacks } from "../web/OutletPlan"
import { tableOf } from "../web/Definition"
import type { Definition } from "../web/Definition"
import type { InvalidPages } from "../web/Page"

/** The HTTP response settings of a handler. The document it writes in is the
 * `DocumentShell` the server provides. */
export interface HandlerOptions<Routes extends AnyRoute> {
  /** Response headers. Personalized documents are private and uncached by default. */
  readonly headers?: (request: Request) => HeadersInit
  /** The HTTP status of a screen the server loaded (one of routes that read a query),
   * typed by the routes (a failure's own error), or none for the default: 200,
   * Failed 500. An address no route has is 404, one that does not decode 400, and
   * one whose data the server does not load 200, before anything loads. */
  readonly status?: (state: RouterState<Routes>) => Option.Option<number>
  /** How long, from the first screen, the response waits for its late entries (60
   * seconds by default). One still loading then is not sent: the document ends, and
   * the client loads it. Twice this, the request's scope (its `requestLayer`
   * included) is closed even if nobody reads or cancels the body. */
  readonly streamTimeout?: Duration.Input
}

const DEFAULT_STREAM_TIMEOUT: Duration.Input = "60 seconds"

/** Where each render's id comes from: a random UUID unless a test says otherwise. */
export const RenderIds = Context.Reference<{ readonly next: Effect.Effect<RenderId> }>("effect-router/server/RenderIds", {
  defaultValue: () => ({ next: Effect.sync(() => RenderId.make(crypto.randomUUID())) }),
})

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
 *
 * A level whose answer said `no-store` (nobody may keep it) still goes with the screen
 * drawn from it, once (`ServerPayload.initialData`): the browser decides that first
 * screen with it, adopts the HTML as it is, and asks the network the next time. It is
 * never written to the client's store, its storage or the history entry.
 *
 * What ships is the query's value encoded with its `success` codec: **every field
 * `success` encodes can reach the browser, even one no view draws.** A route's query
 * returns what its user may see: if a service reads the whole record, the query maps
 * it to that user's view of it. A query whose schemas hold a `Schema.Redacted` never
 * ships, and one whose value does not encode is loaded by the client.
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
): (request: Request) => Effect.Effect<Response, never, Exclude<Reads | PR | SessionIdentity, Out | Built> | Exclude<In, Built> | DocumentShell>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes>,
): (request: Request) => Effect.Effect<Response, never, Reads | SessionIdentity | Exclude<PR, Built> | DocumentShell>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, Out, E, In>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes> & { readonly requestLayer?: (request: Request) => Layer.Layer<Out, E, In> },
) {
  // What this handler has said once of the queries that hold a `Schema.Redacted`.
  const told = MutableHashSet.empty<string>()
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
      const reply = respond(app, options, request, routerScope, told)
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
    }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(CurrentRequest, Option.some(request)))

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
export const CurrentRequest = Context.Reference<Option.Option<Request>>("effect-router/ServerRequest", { defaultValue: () => Option.none() })

/** Once the request is aborted: at once if it already was. */
const aborted = (signal: AbortSignal) => Effect.callback<void>((resume) => {
  const abort = () => resume(Effect.void)
  if (signal.aborted) return abort()
  signal.addEventListener("abort", abort, { once: true })
  return Effect.sync(() => signal.removeEventListener("abort", abort))
})

/** A response made whole, or a first screen whose late entries follow it. */
type Reply = Data.TaggedEnum<{
  Done: { readonly response: Response }
  Streamed: {
    readonly status: number
    /** The document up to the end of its body. */
    readonly first: string
    /** Each late entry's scripts, as it is loaded. */
    readonly late: Stream.Stream<string>
    /** The end of the queue, and of the document. */
    readonly last: string
  }
}>
const Reply = Data.taggedEnum<Reply>()

const done = (response: Response): Reply => Reply.Done({ response })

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

/** What a first screen has besides its data: nothing the server draws (it is loading,
 * or its address is none of a route's), the failure of its load, or the states of its
 * resources, with the entries shipped now and those that follow. */
type Beyond = Data.TaggedEnum<{
  Nothing: {}
  Failed: { readonly entry: Option.Option<ShippedEntry> }
  Resources: {
    readonly states: ReadonlyMap<RouteId, ResourceStates>
    readonly entries: ReadonlyArray<ShippedEntry>
    readonly pending: ReadonlyArray<Pending>
  }
}>
const Beyond = Data.taggedEnum<Beyond>()

const nothingMore: Effect.Effect<Beyond> = Effect.succeed(Beyond.Nothing())

const sameKey = (a: { readonly key: string }, b: { readonly key: string }) => a.key === b.key

/** No time left: an entry that says what happened, and is never drawn as fresh. */
const SPENT: Store.Lifetime = { freshFor: 0, usableFor: 0 }

/** Whether a query's schemas hold a `Schema.Redacted`: one that does never leaves the
 * server, and the client loads it. */
const secret = (query: AnyRouteQuery) => {
  const { args, error, success } = query.source.definition
  return [args, success, error].some(holdsRedacted)
}

/** Says once, for each handler, which queries hold a `Schema.Redacted`. */
const tellRedacted = (said: MutableHashSet.MutableHashSet<string>, queries: ReadonlyArray<AnyRouteQuery>) => Effect.suspend(() => {
  const news = Arr.dedupe(queries.map((query) => query.source.definition.name)).filter((name) => !MutableHashSet.has(said, name))
  news.forEach((name) => MutableHashSet.add(said, name))
  return Effect.forEach(news, (name) =>
    Effect.logWarning(`The query ${name} holds a Schema.Redacted: it is never shipped from the server, and the client loads it.`), { discard: true })
})

/** A query's value encoded with its JSON codec (`success`). None if it does not encode. */
const encodedSuccess = (query: AnyRouteQuery, data: unknown): Effect.Effect<Option.Option<unknown>> =>
  Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(data))

/** A query's value as the entry's result, encoded with its JSON codec. None if it does not encode. */
const successOf = (query: AnyRouteQuery, data: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.map(encodedSuccess(query, data), Option.map((value): ShippedEntry["result"] => ({ _tag: "Success", value })))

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

/**
 * The no-store answers a Ready screen was decided with: each key whose every reader got
 * the same answer, and none of them may keep it, encoded with its query's `success`.
 * Not one the store holds (it ships as an entry), nor one that does not encode.
 */
const onceAnswers = (
  reads: ReadonlyArray<LevelRead>, branch: ReadonlyArray<Queried>, cached: ReadonlySet<string>,
): Effect.Effect<ReadonlyArray<InitialDatum>> =>
  Effect.map(
    Effect.forEach(Object.values(Arr.groupBy(reads, (read) => read.key)), (readers) => {
      const [first] = readers
      const eligible = !cached.has(first.key) && readers.every((read) => !read.keep && Object.is(read.data, first.data))
      const level = Option.filter(Arr.findFirst(branch, ({ at }) => at.route.id === first.routeId), () => eligible)
      return Option.match(level, {
        onNone: () => Effect.succeedNone,
        onSome: ({ query }) =>
          Effect.map(encodedSuccess(query, first.data), Option.map((value): InitialDatum => ({
            key: first.key,
            query: query.source.definition.name,
            value,
          }))),
      })
    }),
    Arr.getSomes,
  )

type ScreenFields<S> = S extends unknown ? Omit<S, "screenId" | "href"> : never
type DocumentScreen = ScreenFields<typeof Screen.Type>

const loadingResources = (part: LayoutScreen): ResourceStates =>
  Object.fromEntries(Object.keys(part.resources).map((name) => [name, { _tag: "Loading" }]))

/** Views written for a render: their HTML, and the regions of theirs that stream. */
interface Drawn {
  readonly html: string
  readonly regions: ReadonlyArray<RouteRegion>
}

/** `inner` written into `wrap`'s slot: none if either is not written. */
const around = <E, R>(
  inner: Option.Option<Drawn>, wrap: (html: string) => Effect.Effect<Option.Option<Drawn>, E, R>,
): Effect.Effect<Option.Option<Drawn>, E, R> =>
  Option.match(inner, {
    onNone: () => Effect.succeedNone,
    onSome: (drawn) => Effect.map(wrap(drawn.html), Option.map((outer) => ({ html: outer.html, regions: [...drawn.regions, ...outer.regions] }))),
  })

/** The layouts around a screen's page, outermost first: a ready or failed screen's. */
const layoutsAround = (screen: DocumentScreen): ReadonlyArray<LayoutScreen> =>
  Match.valueTags(screen, {
    Ready: (ready) => ready.layouts,
    Failed: (failed) => failed.layouts,
    Loading: () => [],
    Invalid: () => [],
    NotFound: () => [],
  })

/** Compose the same page, frame and outer layouts that the browser mounts. Only
 * the resource states whose query values can ship are visible to the renderer. None
 * if any of them is not written: the client draws the screen. */
const writeScreen = Effect.fnUntraced(function*(
  renderer: ViewRendererShape,
  screen: DocumentScreen, views: Views<AnyRoute>, fallbacks: Fallbacks,
  tools: { readonly href: ViewTools["href"]; readonly url: URL }, render: RenderId,
  resources: ReadonlyMap<RouteId, ResourceStates>,
) {
  const draw = (
    view: Option.Option<View<never>>, kind: ViewKind, routeId: Option.Option<RouteId>,
    input: ServerViewInput, slots: ServerViewTarget["slots"] = noSlots,
  ) =>
    Option.match(view, {
      onNone: () => Effect.succeedNone,
      onSome: (one) =>
        Effect.map(renderer.render(one, input, { render, scope: viewScope(kind, routeId), slots }), Option.map((written): Drawn => ({
          html: written.html,
          regions: Option.match(routeId, {
            onNone: () => [],
            onSome: (id) => written.regions.map((region) => ({ ...region, routeId: id })),
          }),
        }))),
    })
  const drawn = Option.flatMap(Option.fromNullishOr(screen.routeId), views.of)
  /** The route's own view of a state it may not draw, if its code is here. */
  const own = (slot: (route: DrawnRoute) => Option.Option<Slot<never>>): Option.Option<View<never>> =>
    Option.flatMap(drawn, (route) => Option.flatMap(slot(route), (said) => said.now()))
  const ready = (part: LayoutScreen, kind: "page" | "layout", slots: ServerViewTarget["slots"] = noSlots) =>
    draw(Option.flatMap(views.of(part.routeId), (route) => route.ready.now()), kind, Option.some(part.routeId), {
      _tag: "Ready", ...tools, params: part.params, search: part.search, data: part.data, dataKey: Store.key(part.key),
      resources: Option.getOrElse(Option.fromNullishOr(resources.get(part.routeId)), () => loadingResources(part)),
    }, slots)
  const failed = (routeId: RouteId, error: unknown, retry: Option.Option<() => void>, view: Option.Option<View<never>>) =>
    draw(Option.orElse(view, () => Option.some(fallbacks.errorView)), "page", Option.some(routeId), { _tag: "Failed", ...tools, error, retry })
  const page = yield* Match.valueTags(screen, {
    NotFound: (found) => draw(Option.some(fallbacks.notFound), "page", Option.none(), { _tag: "NotFound", ...tools, error: found.error }),
    // A bad address fails the same way every time: nothing to try again.
    Invalid: (invalid) => failed(invalid.routeId, invalid.error, Option.none(), own((route) => route.error)),
    // Views that could not be had are the app's to draw: the route's own error view may be one of them.
    Failed: (failure) => failed(
      failure.routeId,
      Match.value(failure.error).pipe(
        Match.tag("LoadDefect", () => LoadDefect.fromServer(failure.routeId)),
        Match.orElse((error) => error),
      ),
      Option.some(() => {}),
      Option.filter(own((route) => route.error), () => failure.error._tag !== "ViewUnavailable"),
    ),
    Loading: (loading) => draw(Option.orElse(own((route) => route.loading), () => Option.some(fallbacks.loadingView)), "page", Option.some(loading.routeId), {
      _tag: "Frame", ...tools, params: loading.params, search: loading.search,
    }),
    Ready: (shown) => ready(shown, "page"),
  })
  // The route's frame goes around a page of its own: not an address no route has, or one that does not decode.
  const frameOf = (own: { readonly routeId: RouteId; readonly params: unknown; readonly search: unknown }) =>
    Option.match(Option.flatMap(drawn, (route) => Option.flatMap(route.frame, (said) => said.now())), {
      onNone: () => Effect.succeed(page),
      onSome: (view) =>
        around(page, (html) => draw(Option.some(view), "frame", Option.some(own.routeId), {
          _tag: "Frame", ...tools, params: own.params, search: own.search,
        }, { outlet: Option.none(), frame: Option.some(html) })),
    })
  const framed = yield* Match.valueTags(screen, {
    Loading: frameOf,
    Ready: frameOf,
    Failed: frameOf,
    Invalid: () => Effect.succeed(page),
    NotFound: () => Effect.succeed(page),
  })
  return yield* Effect.reduce(layoutsAround(screen).toReversed(), () => framed, (inner, layout) =>
    around(inner, (html) => ready(layout, "layout", { outlet: Option.some(html), frame: Option.none() })))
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
  told: MutableHashSet.MutableHashSet<string>,
): Effect.Effect<Reply, InvalidPages | InvalidRoutes, Reads | PR | SessionIdentity | Store.Store | Navigation.Navigation | Scope.Scope | DocumentShell> =>
  Effect.gen(function*() {
    const url = new URL(request.url)
    const render = yield* (yield* RenderIds).next
    // The session the request is for, as the app provides it (`Session.fixed`, say): its
    // `requestLayer`'s, before the caller's.
    const identity = yield* (yield* SessionIdentity).current
    // The app's pages, made now, in the request's scope and with its services: a table
    // of this request's own.
    const views = yield* tableOf(app.tree, yield* app.pages)
    const shell = yield* DocumentShell
    const fallbacks = defaults.fallbacksOf(app.screens)
    const renderer = yield* ViewRenderer
    const tools = { url, href: unsafeCoerce<ViewTools["href"]>(app.tree.href) }
    const drawViews = (screen: DocumentScreen, resources: ReadonlyMap<RouteId, ResourceStates> = new Map()) =>
      writeScreen(renderer, screen, views, fallbacks, tools, render, resources).pipe(
        Effect.catchCause(unlessInterrupted((cause) =>
          Effect.as(Effect.logWarning("The view could not be drawn on the server.", cause), Option.none<Drawn>()))),
      )
    /** The client will load its own data. A marked shell can still have the screen drawn. */
    const clientOnly = (status: number, screen: ServerPayload["screen"], routeId: RouteId | null, initial: Option.Option<DocumentScreen>) => {
      const payload: ServerPayload = {
        href: url.pathname + url.search, status, screen, routeId, rendered: false, render, identity, entries: [], pending: [],
      }
      return Match.valueTags(shell, {
        Marked: (marked) =>
          Effect.map(
            Option.match(initial, { onNone: () => Effect.succeedNone, onSome: (first) => drawViews(first) }),
            (drawn) => complete(Shell.write(marked, {
              html: Option.getOrElse(Option.map(drawn, (one) => one.html), () => ""),
              payload: serializePayload({ ...payload, rendered: Option.isSome(drawn) }),
              tail: "None",
            }), status),
          ),
        Parsed: (parsed) => Effect.map(parsed.parse, (dom) => complete(Shell.writeParsed(dom, serializePayload(payload), false), status)),
      })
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
        Match.tag("Refused", ({ at, cause }) => clientOnly(refusalStatus(cause), "Failed", at.id, Option.none())),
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
      yield* tellRedacted(told, secrets.map(({ query }) => query))
      return yield* Option.match(Option.filter(Option.all(queries), () => secrets.length === 0), {
        onNone: () => clientOnly(200, "Loading", page.route.id, Option.some({ _tag: "Loading", routeId: page.route.id, params: page.params, search: page.search })),
        onSome: (levels) => rendered(levels, given),
      })
    })

    // Every route of the screen reads a query: loaded here, and drawn whether it is
    // Ready or Failed (its error view, with the status the app says).
    const rendered = Effect.fnUntraced(function*(
      branch: ReadonlyArray<Queried>, given: ReadonlyMap<MountedRoute, Context.Context<never>>,
    ) {
      // Draws at once, once the views' code is here: a lazy view loads before the commit.
      const drawing: Renderer.RendererShape = { show: (_, apply) => apply, prepare: views.prepare }
      // The resources that are queries start as soon as their route's data is here,
      // beside a slower layout: whatever is fresh when the screen is drawn goes with it.
      const started = new Map<string, Effect.Effect<Store.CacheRead, typeof LoadError.Type>>()
      // The read each level of a Ready screen was decided with, by screen: the one drawn
      // says which of its answers nobody may keep.
      const readsOf = new Map<ScreenId, ReadonlyArray<LevelRead>>()
      // Built for one render, which runs no action: what only the routes' actions use
      // is never read, so the server asks for what reading them needs alone.
      const router = yield* unsafeCoerce<Effect.Effect<Router<Routes>, InvalidRoutes, Store.Store | Navigation.Navigation | SessionIdentity | Scope.Scope | Reads>>(
        Router.make({
          routes: app.tree,
          resources: false,
          initialGuards: given,
          onResourceStarted: (key, answer) => started.set(key, answer),
          onScreenReads: (screenId, reads) => readsOf.set(screenId, reads),
        }),
      ).pipe(
        Effect.provideService(Renderer.Renderer, drawing),
        // Acquire the router's subscriptions in the render scope.
        Effect.provideService(Scope.Scope, routerScope),
      )
      yield* router.firstScreen
      const state = router.snapshot()
      const screen = state.screen
      const defect = Option.flatMap(Option.liftPredicate(screen, Screen.isAnyOf(["Failed"])), (failed) =>
        Option.liftPredicate(failed.error, (error): error is LoadDefect => error._tag === "LoadDefect"))
      yield* Effect.forEach(Option.toArray(defect), (error) =>
        Effect.logError("The server could not load route " + screen.routeId, error.cause))
      // The state the router keeps, read typed by the routes it was built with.
      const status = Option.getOrElse(
        Option.flatMap(Option.fromNullishOr(options.status), (said) => said(unsafeCoerce<RouterState<Routes>>(state))),
        () => statusOf[screen._tag],
      )

      // Only the entries this screen reads, each encoded with its own query's JSON codec
      // and with the time it may still be used: nothing else the store holds goes out.
      const ofBranch = Arr.getSomes(yield* Effect.forEach(
        Arr.dedupeWith(branch.map((level) => ({ key: keyAt(level), query: level.query })), sameKey),
        ({ key, query }) => shipped(router.store, key, query),
      ))

      // The no-store answers the Ready screen was decided with, each under its query's key,
      // encoded with its `success` codec: shipped once, for that screen, if it is drawn.
      // A key two levels read with different answers is left out (neither is the one):
      // the client loads it. One the store holds (cacheable) goes as an entry instead.
      const initialData = yield* Screen.match({
        Ready: (ready) => onceAnswers(readsOf.get(ready.screenId) ?? [], branch, new Set(ofBranch.map(({ entry }) => entry.key))),
        Failed: () => Effect.succeed<ReadonlyArray<InitialDatum>>([]),
        Loading: () => Effect.succeed<ReadonlyArray<InitialDatum>>([]),
        Invalid: () => Effect.succeed<ReadonlyArray<InitialDatum>>([]),
        NotFound: () => Effect.succeed<ReadonlyArray<InitialDatum>>([]),
      })(screen)
      /** What goes with a payload whose screen is drawn: the no-store answers it was drawn with. */
      const drawnWith = (drawn: boolean) =>
        Bool.match(drawn && initialData.length > 0, { onTrue: () => ({ initialData }), onFalse: () => ({}) })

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
            .flatMap(([name, query]) => Arr.filter([query], isRouteQuery).map((one) => ({ at, name, query: one }))))
        const queries = asked.map(({ query }) => query)
        yield* tellRedacted(told, queries.filter(secret))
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
        const states = new Map([...ready.layouts, ready].map((level) => [level.routeId, {
          ...loadingResources(level),
          ...Object.fromEntries(keyed
            .filter(({ at, key }) => at.route.id === level.routeId && included.has(key))
            .map(({ name, key }) => [name, { _tag: "Ready" as const, value: included.get(key) }])),
        }]))
        const pending = late.map(({ at, key, query }): Pending => ({
          bindings: keyed.filter((binding) => binding.key === key).map(({ at, name }) => ({ routeId: at.route.id, name })),
          key,
          query,
          // What its route's guards gave: they passed, or there would be no screen.
          context: Option.getOrElse(Option.fromNullishOr(given.get(at.route)), () => Context.empty()),
          started: Option.fromNullishOr(started.get(key)),
        }))
        return Beyond.Resources({ entries: entries.map(({ entry }) => entry), pending, states })
      })

      const beyond = yield* Screen.match({
        Ready: resources,
        Failed: (failed) => Effect.map(failure(failed), (entry) => Beyond.Failed({ entry })),
        Loading: () => nothingMore,
        Invalid: () => nothingMore,
        NotFound: () => nothingMore,
      })(screen)
      const late = Beyond.$match(beyond, {
        Nothing: () => [],
        Failed: () => [],
        Resources: ({ pending }) => pending,
      })

      const payload: ServerPayload = {
        render,
        identity,
        href: screen.href,
        status,
        screen: screen._tag,
        routeId: screen.routeId,
        rendered: false,
        entries: [...ofBranch.map(({ entry }) => entry), ...Beyond.$match(beyond, {
          Nothing: () => [],
          Failed: ({ entry }) => Option.toArray(entry),
          Resources: ({ entries }) => entries,
        })],
        pending: late.map(({ key, query }) => ({ key, query: query.source.definition.name })),
      }
      // Whether the screen can be drawn here, and with which states of its resources.
      const drawable = Beyond.$match(beyond, {
        Nothing: () => Option.none<ReadonlyMap<RouteId, ResourceStates>>(),
        Failed: () => Option.some(new Map()),
        Resources: ({ states }) => Option.some(states),
      })
      const written = yield* Match.valueTags(shell, {
        Marked: (marked) => Effect.map(
          Option.match(drawable, { onNone: () => Effect.succeedNone, onSome: (states) => drawViews(screen, states) }),
          (drawn) => {
            const regions = Option.match(drawn, { onNone: () => [], onSome: (one) => one.regions })
            return {
              regions,
              parts: Shell.write(marked, {
                html: Option.getOrElse(Option.map(drawn, (one) => one.html), () => ""),
                payload: serializePayload({ ...payload, rendered: Option.isSome(drawn), ...drawnWith(Option.isSome(drawn)) }),
                tail: Shell.tailOf(late.length > 0, regions.length > 0),
              }),
            }
          },
        ),
        Parsed: (parsed) => Effect.gen(function*() {
          const dom = yield* parsed.parse
          const root = Option.fromNullishOr(dom.document.querySelector<HTMLElement>(parsed.root))
          // Drawn and read in one go, the outlet mounted in a scope of its own: its unmount
          // empties the element, so the HTML is read before. The views draw with this
          // request's own document (`ViewTools.document`), never the global scope's, so
          // requests drawn at once never share one. A view that throws is a defect, and the
          // client draws that screen instead.
          const draw = (into: HTMLElement) =>
            Effect.scoped(Effect.map(
              Outlet.mount(router, into, views, fallbacks),
              () => into.innerHTML,
            )).pipe(Effect.provide(Dom.layer({ document: dom.document, base: () => url })))
          const html = yield* Option.match(Option.filter(root, () => Option.isSome(drawable)), {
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
          return {
            regions: [] as ReadonlyArray<RouteRegion>,
            parts: Shell.writeParsed(dom, serializePayload({ ...payload, rendered: Option.isSome(html), ...drawnWith(Option.isSome(html)) }), late.length > 0),
          }
        }),
      })
      return yield* Arr.match(late, {
        onEmpty: () => Effect.succeed(complete(written.parts, status)),
        onNonEmpty: (pending) =>
          streaming(written.parts, payload, pending, written.regions, router.store, options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT),
      })
    })

    const found = yield* matchChain(app.tree.mounted, url)
    return yield* Option.match(found, {
      onNone: () => clientOnly(404, "NotFound", null, Option.some({ _tag: "NotFound", routeId: null, error: new RouteNotFound({ href: url.pathname + url.search }) })),
      // Its address is decoded, which runs no loader, for its status.
      onSome: ({ page, layouts }) =>
        Match.valueTags(page, {
          Decoded: (decoded) => guarded(decoded, [...layouts, decoded]),
          Invalid: (invalid) => clientOnly(400, "Invalid", invalid.route.id, Option.some({ _tag: "Invalid", routeId: invalid.route.id, error: invalid.error })),
        }),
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
  return Reply.Streamed({ status: payload.status, first: document.first, late, last: Shell.endOfStream(document) })
})

/** How one late entry ended, without its interruption: one interrupted on its own is
 * left to the client, as one that failed, and the response goes on with the others.
 * The request's own end still ends them all, with the stream that reads them. */
const settled = (fiber: Fiber.Fiber<Option.Option<string>>) =>
  Effect.map(Fiber.await(fiber), Exit.match({
    onSuccess: (script) => script,
    onFailure: () => Option.none<string>(),
  }))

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
        const patches = yield* Effect.forEach(regions, (region) => {
          const value = state(region.routeId)
          return Effect.map(region.html(value), (html) =>
            `<template data-router-patch="${escapeAttribute(region.id)}" data-router-render="${escapeAttribute(render)}" data-router-state="${value._tag}">${html}</template>` +
            `<script>self.${LATE_QUEUE}.patch(document.currentScript.previousElementSibling)</script>`).pipe(
              Effect.catchCause(unlessInterrupted((cause) =>
                Effect.as(Effect.logWarning("A streamed region could not be drawn; the client draws it.", cause), ""))),
            )
        })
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

const complete = (parts: DocumentParts, status: number) =>
  done(new Response(parts.first + parts.last, { status, headers: HTML }))

export const ServerRouter = { handler, CurrentRequest, DocumentShell, RenderIds }
