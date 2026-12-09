import { Context, Deferred, Duration, Effect, Exit, Fiber, Layer, Match, MutableHashSet, MutableRef, Option, Schema, Scope, Stream } from "effect"
import type { AnyRoute, AsLayout } from "../core/Route"
import type { SessionIdentity } from "../core/Session"
import { none as CacheNone } from "../core/Cache"
import type { Cache } from "../core/Cache"
import { OnNoStore } from "../core/query/ReadPolicy"
import { Loads } from "../core/Loads"
import * as Store from "../core/Store"
import type { RouterState } from "../core/router/State"
import * as Memory from "../navigation/Memory"
import type { Navigation } from "../navigation/Navigation"
import type { Definition } from "../web/Definition"
import { DEFAULT_STREAM_TIMEOUT, HTML } from "./DocumentResponse"
import type { Personal } from "./DocumentResponse"
import { respond } from "./RenderDocument"
import { RenderIds } from "./RenderPayload"
import { CurrentRequest, aborted, unlessInterrupted } from "./Request"
import { DocumentShell } from "./Shell"

export { InitialDatum, LateEntry, ServerPayload, ShippedEntry } from "../core/ServerPayload"
export { PAYLOAD_ID } from "../web/Transport"
export { RenderIds, serializeLate, serializePayload } from "./RenderPayload"
export { CurrentRequest, aborted } from "./Request"

/** The HTTP response settings of a handler. The document it writes in is the
 * `DocumentShell` the server provides. */
export interface HandlerOptions<Routes extends AnyRoute, CacheError = never, CacheNeeds = Loads> {
  /** Response headers. Personalized documents are private and uncached by default.
   * A custom Content-Security-Policy can use the same nonce as the document. */
  readonly headers?: (request: Request, nonce?: string) => HeadersInit
  /** Generate a fresh cryptographically random nonce per document, or use one supplied
   * by trusted server middleware. The default policy is script-src 'nonce-…'.
   * Mark trusted entries in the app's HTML with nonce="__ROUTER_NONCE__". */
  readonly scriptNonce?: boolean | ((request: Request) => string)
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
  /** The cache each request reads through: built anew for every request, over the
   * loads in flight the handler adds (`Loads`, which a cache may need). One that keeps
   * nothing by default; `Cache.memory` of `effect-router/cache` keeps what one request
   * reads for the rest of it. One that fails to be built answers the request with a
   * 500; what else it needs, the handler needs. */
  readonly cache?: Layer.Layer<Cache, CacheError, CacheNeeds>
}

// CSP accepts standard and URL-safe base64. Validate middleware input before putting
// it into both an HTML attribute and an HTTP header.
const decodeNonce = Schema.decodeUnknownSync(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/_-]+={0,2}$/u)))

function nonceFor(option: boolean | ((request: Request) => string) | undefined, request: Request) {
  if (typeof option === "function") return decodeNonce(option(request))
  if (option) return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
}

const PRIVATE = { "cache-control": "private, no-store" }

/** The headers the app said, and ours for each name it said nothing of. */
const withDefaults = (said: Headers, ours: Readonly<Record<string, string>>) =>
  new Headers([...Object.entries(ours).filter(([name]) => !said.has(name)), ...said])

/** The app's headers, but kept by nobody. */
const privately = (said: Headers) => {
  const headers = new Headers(said)
  headers.set("cache-control", PRIVATE["cache-control"])
  return headers
}

/** A response made whole, with the app's headers over its own. */
const headed = (response: Response, headers: Headers) => {
  headers.forEach((value, name) => response.headers.set(name, value))
  return response
}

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
type Built = Navigation | Store.Store | Cache | Loads | Scope.Scope


export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, Out, E, In, CE = never, CR = never>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes | AsLayout<Layouts>, CE, CR> & {
    /** Acquired per request and released after the entire response body, including streamed queries. */
    readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  },
): (request: Request) => Effect.Effect<Response, never, Exclude<Reads | PR | SessionIdentity, Out | Built> | Exclude<In, Built> | Exclude<CR, Loads> | DocumentShell>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, CE = never, CR = never>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes | AsLayout<Layouts>, CE, CR>,
): (request: Request) => Effect.Effect<Response, never, Exclude<Reads | PR, Built> | SessionIdentity | Exclude<CR, Loads> | DocumentShell>
export function handler<Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, Out, E, In, CE, CR>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: HandlerOptions<Routes | AsLayout<Layouts>, CE, CR> & { readonly requestLayer?: (request: Request) => Layer.Layer<Out, E, In> },
) {
  // What this handler has said once of the queries that hold a `Schema.Redacted`.
  const told = MutableHashSet.empty<string>()
  return (request: Request) => Effect.gen(function*() {
    const nonce = nonceFor(options.scriptNonce, request)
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
    const privateRead = MutableRef.make(false)
    const prepare = Effect.gen(function*() {
      // A child MemoMap can reuse its parent's Store. Private layers need a new root.
      const memo = yield* Layer.makeMemoMap
      // The request's cache: one that keeps nothing unless the handler says otherwise,
      // built in the request's own MemoMap, where its `requestLayer` shares what they both use.
      const cache = Store.ports(options.cache ?? CacheNone)
      const privateLayers = Layer.mergeAll(Memory.layerMemory(request.url), Layer.effect(Store.Store, Store.fromPorts).pipe(Layer.provideMerge(cache)))
      // The request's own store and history, built first: what its `requestLayer` is
      // built over, and so released last, after the services it gave.
      const local = yield* Layer.buildWithMemoMap(privateLayers, memo, scope)
      const store = Context.get(local, Loads)
      MutableRef.set(loads, store.interruptLoads)
      const reply = respond(app, options, request, routerScope, told, nonce)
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
    }).pipe(
      Effect.provideService(OnNoStore, () => { MutableRef.set(privateRead, true) }),
      Effect.provideService(Scope.Scope, scope),
      Effect.provideService(CurrentRequest, Option.some(request)),
    )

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
      const said = new Headers(options.headers?.(request, nonce))
      if (nonce !== undefined && !said.has("content-security-policy")) {
        said.set("content-security-policy", `script-src 'nonce-${nonce}'`)
      }
      // A document nobody may keep goes so, whatever the app's headers say of it.
      const kept = (personal: Option.Option<Personal>) =>
        Option.match(Option.orElse(personal, () => Option.as(Option.liftPredicate(MutableRef.get(privateRead), Boolean),
          { routeId: null, reason: "a no-store read" as const })), {
          onNone: () => Effect.succeed(said),
          onSome: ({ routeId, reason }) =>
            Effect.as(
              Effect.when(
                Effect.logWarning(`The document of ${new URL(request.url).pathname} (route ${routeId ?? "none"}) was drawn with ${reason}: it goes private, no-store, not ${said.get("cache-control")} as its headers asked.`),
                Effect.sync(() => said.has("cache-control") && said.get("cache-control") !== PRIVATE["cache-control"]),
              ),
              privately(said),
            ),
        })
      return yield* Match.value(reply).pipe(
        Match.tag("Done", ({ response, personal }) =>
          Effect.flatMap(kept(personal), (headers) => Effect.as(close(Exit.void), headed(response, withDefaults(headers, PRIVATE))))),
        Match.tag("Streamed", (streamed) => Effect.gen(function*() {
          const headers = yield* kept(streamed.personal)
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
          return new Response(readable, { status: streamed.status, headers: withDefaults(headers, { ...PRIVATE, ...HTML }) })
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

export const ServerRouter = { handler, CurrentRequest, DocumentShell, RenderIds }
