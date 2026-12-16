import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Match,
  MutableHashSet,
  MutableRef,
  Option,
  Predicate,
  Schema,
  Scope,
  Stream,
} from "effect"
import type { AnyRoute, AsLayout } from "../core/route/Route"
import type { SessionIdentity } from "../core/Session"
import { none as CacheNone } from "../core/cache/Cache"
import type { Cache } from "../core/cache/CachePort"
import { directivesOf } from "../core/cache/Freshness"
import { NoStoreSeen } from "../core/query/ReadPolicy"
import { Loads, layer as LoadsLayer } from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import * as Memory from "../navigation/Memory"
import { Navigation } from "../core/Navigation"
import type { Definition } from "../dom/Definition"
import { DEFAULT_FIRST_SCREEN_TIMEOUT, DEFAULT_STREAM_TIMEOUT, HTML } from "./document/DocumentResponse"
import type { Personal, Reply } from "./document/DocumentResponse"
import { respond } from "./document/RenderDocument"
import { CurrentRequest, aborted, unlessInterrupted } from "./Request"
import * as RequestLifecycle from "./RequestLifecycle"
import { asksTimings, stage, timed } from "./ActionTiming"
import { DocumentShell } from "./document/Shell"
import type * as Shell from "./document/Shell"
import type { ViewRenderer } from "../dom/DomView"
import type { HandlerOptions } from "./HandlerOptions"
import { Answer, dispatcher, type ActionNeeds, type Binding } from "./Actions"
import { DEFAULT_MAX_FORM_BYTES } from "./FormBody"
import { make as collectHeaders, ResponseHeaders } from "./ResponseHeaders"
import { canonicalOf, movedTo } from "./TrailingSlash"

export { CurrentRequest, aborted } from "./Request"
export type { HandlerOptions } from "./HandlerOptions"

// CSP accepts standard and URL-safe base64. Validate middleware input before putting
// it into both an HTML attribute and an HTTP header.
const decodeNonce = /*#__PURE__*/ Schema.decodeUnknownSync(
  /*#__PURE__*/ Schema.String.check(/*#__PURE__*/ Schema.isPattern(/^[A-Za-z0-9+/_-]+={0,2}$/u)),
)

function nonceFor(option: boolean | ((request: Request) => string) | undefined, request: Request) {
  if (Predicate.isFunction(option)) return decodeNonce(option(request))
  if (option) return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
}

const PRIVATE = { "cache-control": "private, no-store" }

/** What every document says of itself unless the app's headers say otherwise: no
 * content sniffing, and only the origin in the Referer of a cross-origin request. */
const DOCUMENT = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" }

/** The span a request is served in, by what it asks for: its method and path, never its
 * query or body, which may hold what only its reader may see. What it loads and runs
 * are spans under it, for a tracer the app provides. */
const served = (kind: "document" | "action" | "query", request: Request) =>
  Effect.withSpan(
    "Adeptus." + kind,
    {
      kind: "server",
      attributes: { "http.request.method": request.method, "url.path": new URL(request.url).pathname },
    },
    // Served once a request: where each starts is always here.
    { captureStackTrace: false },
  )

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

/** What the handler builds for each request before its `requestLayer`, which may
 * use them: the request's own history and store, and its scope. Never the caller's. */
export type Built = Navigation | Store.Store | Cache | Loads | Scope.Scope | ResponseHeaders

type Bindings = ReadonlyArray<Binding<unknown>>
/** A response handed over as it is, with only the app's headers added. */
interface Direct {
  readonly _tag: "Direct"
  readonly response: Response
}
type OptionsFor<Routes extends AnyRoute, CE, CR, B extends Bindings> = Omit<
  HandlerOptions<Routes, CE, CR>,
  "actions"
> & { readonly actions?: B }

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
 * Deferred queries start beside the screen. The first screen can be sent with
 * regions pending. Each answer follows as it completes. By default a no-store
 * response sends only an omission signal, allowing the client to read immediately.
 * `Route.query(Source, args, { delivery: "hydrate-no-store" })` authorizes one private delivery
 * of that response. With `delivery: "client"` there is no server read or reservation.
 * The response's body holds the request's scope: when it ends, is
 * cancelled, or the request is aborted, every load still under way is interrupted.
 *
 * Each level must have a public contract, either a query, an omitted loader,
 * or an Effect loader with `ssr: true` and `load.success`. Every field encoded by
 * that schema or `load.error` can reach the browser. A missing contract or
 * `ssr: false` on any level leaves the whole branch for the client to load.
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
 *
 * @since 0.1.0
 * @category Server
 */
export function handler<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  Out,
  E,
  In,
  CE = never,
  CR = never,
  const B extends Bindings = readonly [],
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: OptionsFor<Routes | AsLayout<Layouts>, CE, CR, B> & {
    /** Acquired per request and released after the entire response body, including streamed queries. */
    readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  },
): (
  request: Request,
) => Effect.Effect<
  Response,
  never,
  | Exclude<Reads | PR | ActionNeeds<Routes, B[number]> | SessionIdentity | ViewRenderer | DocumentShell, Out | Built>
  | Exclude<In, Built>
  | Exclude<CR, Loads>
>
export function handler<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  CE = never,
  CR = never,
  const B extends Bindings = readonly [],
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: OptionsFor<Routes | AsLayout<Layouts>, CE, CR, B>,
): (
  request: Request,
) => Effect.Effect<
  Response,
  never,
  | Exclude<Reads | PR | ActionNeeds<Routes, B[number]>, Built>
  | SessionIdentity
  | Exclude<CR, Loads>
  | DocumentShell
  | ViewRenderer
>
export function handler<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  Out,
  E,
  In,
  CE,
  CR,
  B extends Bindings,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: OptionsFor<Routes | AsLayout<Layouts>, CE, CR, B> & {
    readonly requestLayer?: (request: Request) => Layer.Layer<Out, E, In>
  },
) {
  const routes = requestHandlers(app, { ...options, requestLayer: options.requestLayer ?? (() => Layer.empty) })
  return (request: Request) =>
    routes.action(request, Effect.asSome(Effect.service(DocumentShell))) ?? routes.document(request)
}

/** Documents, forms and HTTP reads share the request's acquisition, cancellation
 * and teardown. Only a document needs a shell or has a streaming lifetime. */
export function requestHandlers<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  Out,
  E,
  In,
  CE,
  CR,
  B extends Bindings,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: OptionsFor<Routes | AsLayout<Layouts>, CE, CR, B> & {
    readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  },
) {
  // What this handler has said once of the queries that hold a `Schema.Redacted`.
  const told = MutableHashSet.empty<string>()
  const appMemoMap = options.appMemoMap ?? Layer.makeMemoMapUnsafe()
  // Validate the tree once, before even a document-only request can run guards.
  const dispatch = dispatcher(app.tree, options.actions ?? [], {
    maxFormBytes: options.maxFormBytes ?? DEFAULT_MAX_FORM_BYTES,
  })
  const run = Effect.fnUntraced(
    function* <R>(
      request: Request,
      document: boolean,
      respondTo: (
        scope: Scope.Scope,
        reusable: Effect.Effect<boolean>,
        nonce?: string,
      ) => Effect.Effect<Reply | Direct, unknown, R>,
    ) {
      // A form's answer can be a document too: the page it was posted from, drawn again.
      const nonce = nonceFor(options.scriptNonce, request)
      const lifecycle = yield* RequestLifecycle.make
      const { scope, routerScope, drain, close } = lifecycle
      // What the app adds to this response: its cookies and headers.
      const appHeaders = yield* collectHeaders
      const privateRead = MutableRef.make(false)
      // A reusable document needs its emission time in the payload. Both the
      // encoder and the final response consult the same per-request headers.
      const declared = yield* Effect.cached(Effect.sync(() => new Headers(options.headers?.(request, nonce))))
      // Without a `cache-control` of the app's, the document goes `private, no-store`:
      // nothing to parse.
      const reusable = Effect.map(declared, (headers) => {
        const control = headers.get("cache-control")
        return !MutableRef.get(privateRead) && control !== null && !directivesOf(control).has("no-store")
      })
      const prepare = Effect.gen(function* () {
        // A child of the application's MemoMap: a request reuses what the application
        // built once, and what it builds itself is its own. Its cache and loads are
        // never looked up in the parent, so no request can see another's store.
        const requestCache = options.cache ?? CacheNone
        const memo = Layer.forkMemoMapUnsafe(appMemoMap, { fresh: [requestCache, LoadsLayer] })
        // The request's cache: one that keeps nothing unless the handler says otherwise,
        // built in the request's own MemoMap, where its `requestLayer` shares what they both use.
        const ports = yield* Layer.buildWithMemoMap(Store.ports(requestCache), memo, scope)
        // The request's own store and history, made first, in its scope, and with no
        // Layer: nothing else can share them. What its `requestLayer` is built over, and
        // so released last, after the services it gave.
        const { backend } = yield* Memory.makeMemory(request.url)
        const local = Context.add(
          Context.add(ports, Navigation, backend),
          Store.Store,
          yield* Effect.provide(Store.fromPorts, ports),
        )
        const store = Context.get(local, Loads)
        lifecycle.setEndLoads(store.interruptLoads)
        const reply = respondTo(routerScope, reusable, nonce)
        const services = yield* stage(
          "services",
          Effect.suspend(() => Layer.buildWithMemoMap(options.requestLayer(request), memo, scope)),
        ).pipe(
          Effect.provide(local),
          // Released after the branch Layers, and after the loads their finalizers
          // started and did not wait for: those use these services too.
          Effect.tap(() => Scope.addFinalizer(scope, store.interruptLoads)),
        )
        return yield* Effect.provide(reply, Context.merge(services, local))
      }).pipe(
        Effect.provideService(NoStoreSeen, Option.some(privateRead)),
        Effect.provideService(ResponseHeaders, appHeaders.service),
        Effect.provideService(Scope.Scope, scope),
        Effect.provideService(CurrentRequest, Option.some(request)),
      )

      // Keep cleanup outside the mask so a pending interruption during response setup
      // still closes the scope before the handler hands the response to its caller.
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* Effect.when(
            Effect.interrupt,
            Effect.sync(() => request.signal.aborted),
          )
          // A Layer can be lending its services to a store-owned load. Keep a handle to
          // preparation so either interruption can stop the reader and its load together.
          const preparation = yield* Effect.forkChild(prepare)
          const stop = Effect.all([Effect.exit(Fiber.interrupt(preparation)), Effect.exit(drain)], {
            concurrency: "unbounded",
          }).pipe(Effect.flatMap(Exit.asVoidAll))
          // A document's first screen has a deadline: a blocking loader cannot hold the
          // connection and its services forever. A form or a query runs to its end.
          const settled = document
            ? Effect.timeoutOption(Fiber.join(preparation), options.firstScreenTimeout ?? DEFAULT_FIRST_SCREEN_TIMEOUT)
            : Effect.asSome(Fiber.join(preparation))
          const outcome = yield* restore(
            Effect.raceFirst(settled, Effect.andThen(aborted(request.signal), Effect.interrupt)),
          ).pipe(Effect.onInterrupt(() => stop))
          if (Option.isNone(outcome)) {
            yield* stop
            yield* Effect.logWarning(
              `The first screen of ${new URL(request.url).pathname} was not ready in time; the request was answered 504 and its loads were interrupted.`,
            )
            return yield* Effect.as(
              close(Exit.void),
              new Response("Gateway Timeout", {
                status: 504,
                headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
              }),
            )
          }
          const reply = outcome.value
          if (reply._tag === "Direct") {
            yield* appHeaders.writeTo(reply.response.headers)
            return yield* Effect.as(stage("release", close(Exit.void)), reply.response)
          }
          const said = yield* declared
          if (nonce !== undefined && !said.has("content-security-policy")) {
            said.set("content-security-policy", `script-src 'nonce-${nonce}'; object-src 'none'; base-uri 'none'`)
          }
          // The app's own headers and cookies go last. A document that sets a cookie is
          // its reader's alone: private, no-store.
          const sent = (headers: Headers) =>
            Effect.gen(function* () {
              const out = (yield* appHeaders.setsCookies) ? privately(headers) : new Headers(headers)
              yield* appHeaders.writeTo(out)
              return out
            })
          // A document nobody may keep goes so, whatever the app's headers say of it.
          const kept = (personal: Option.Option<Personal>) =>
            Option.match(
              Option.orElse(personal, () =>
                Option.as(Option.liftPredicate(MutableRef.get(privateRead), Boolean), {
                  routeId: null,
                  reason: "a no-store read" as const,
                }),
              ),
              {
                onNone: () => Effect.succeed(said),
                onSome: ({ routeId, reason }) =>
                  Effect.as(
                    Effect.when(
                      Effect.logWarning(
                        `The document of ${new URL(request.url).pathname} (route ${routeId ?? "none"}) was drawn with ${reason}: it goes private, no-store, not ${said.get("cache-control")} as its headers asked.`,
                      ),
                      Effect.sync(
                        () => said.has("cache-control") && said.get("cache-control") !== PRIVATE["cache-control"],
                      ),
                    ),
                    privately(said),
                  ),
              },
            ).pipe(Effect.flatMap(sent))
          return yield* Match.value(reply).pipe(
            Match.tag("Done", ({ response, personal }) =>
              Effect.flatMap(kept(personal), (headers) =>
                Effect.as(close(Exit.void), headed(response, withDefaults(headers, { ...PRIVATE, ...DOCUMENT }))),
              ),
            ),
            Match.tag("Streamed", (streamed) =>
              Effect.gen(function* () {
                const headers = yield* kept(streamed.personal)
                const body = Stream.make(streamed.first).pipe(
                  Stream.concat(streamed.late),
                  Stream.concat(Stream.make(streamed.last)),
                  Stream.encodeText,
                  Stream.onExit(close),
                )
                const readable = Stream.toReadableStreamWith(body, yield* Effect.context<never>(), {
                  signal: request.signal,
                })
                const lifetime = Duration.times(
                  Duration.fromInputUnsafe(options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT),
                  2,
                )
                yield* lifecycle.armBackstop(lifetime)
                return new Response(readable, {
                  status: streamed.status,
                  headers: withDefaults(headers, { ...PRIVATE, ...HTML, ...DOCUMENT }),
                })
              }),
            ),
            Match.exhaustive,
          )
        }),
      ).pipe(Effect.onError((cause) => stage("release", close(Exit.failCause(cause)))))
    },
    Effect.catchCause(
      unlessInterrupted((cause) =>
        Effect.as(
          Effect.logError("The server could not render the page.", cause),
          new Response("Internal Server Error", {
            status: 500,
            headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
          }),
        ),
      ),
    ),
  )

  const asDirect = (response: Response): Reply | Direct => ({ _tag: "Direct", response })
  const direct = <R>(request: Request, response: Effect.Effect<Response, unknown, R>) =>
    run(request, false, () => Effect.map(response, asDirect)).pipe(served("query", request))
  return {
    direct,
    /** A form's submission. A native one the action did not save is answered with the
     * page it was posted from, drawn in `shell` with what became of it
     * (`RouterStatus.action`), or with its form page when there is no shell. */
    action: <SR>(request: Request, shell: Effect.Effect<Option.Option<Shell.Shell>, never, SR>) => {
      if (!options.actions?.length || request.method === "GET" || request.method === "HEAD") return undefined
      const answered = run(request, false, (scope, _reusable, nonce) =>
        Effect.flatMap(
          dispatch(request),
          Answer.$match({
            Answered: ({ response }) => Effect.succeed(asDirect(response)),
            Rejected: (rejected) =>
              Effect.flatMap(
                shell,
                Option.match({
                  onNone: () => Effect.succeed(asDirect(rejected.fallback)),
                  onSome: (template) =>
                    respond(
                      app,
                      { ...options, reusable: Effect.succeed(false) },
                      request,
                      scope,
                      told,
                      nonce,
                      Option.some(rejected),
                    ).pipe(Effect.provideService(DocumentShell, template)),
                }),
              ),
          }),
        ),
      ).pipe(served("action", request))
      // Its stages' timings, read from their spans, only for an entry built to tell them.
      return options.actionTimings === true && asksTimings(request) ? timed(answered) : answered
    },
    document: (request: Request) =>
      Option.match(canonicalOf(options.trailingSlash ?? "ignore", new URL(request.url)), {
        // An address the trailing-slash policy moves is answered before anything runs.
        onSome: (to) => Effect.succeed(movedTo(to)),
        onNone: () =>
          run(request, true, (scope, reusable, nonce) =>
            respond(app, { ...options, reusable }, request, scope, told, nonce, Option.none()),
          ).pipe(served("document", request)),
      }),
  }
}
