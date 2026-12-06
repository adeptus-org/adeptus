import { Cause, Context, Deferred, Duration, Effect, Exit, Fiber, Layer, Option, Result, Schema, Scope, Stream } from "effect"
import { Router } from "../core/Router"
import type { RouterState } from "../core/Router"
import { matchChain, runGuards } from "../core/Route"
import type { AnyRoute, ErrorOf } from "../core/Route"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { LATE_QUEUE, LateEntry, lateQueueScript, outputOf, PAYLOAD_ID, ServerPayload, shorter, ShippedEntry } from "../core/ServerPayload"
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
import * as defaults from "../web/defaults"
import { Outlet } from "../web/Outlet"
import type { OutletOptions } from "../web/Outlet"
import * as Page from "../web/Page"
import type { ErrorViewProps, View } from "../web/View"
import type { AppServices, TreeOf } from "../web/WebRouter"

/**
 * A document of the server's DOM (linkedom, happy-dom: the app chooses), parsed from
 * the template: its `document` and the classes the views and the outlet name
 * (`HTMLElement`, `DocumentFragment`…). The router brings none, so it runs wherever
 * the app's DOM does, a Worker included.
 */
export interface ServerDom {
  readonly document: Document
}

export interface HandlerOptions<Routes extends ReadonlyArray<AnyRoute>, Pages extends ReadonlyArray<Page.Any>> {
  readonly routes: Routes
  /** Response headers. Personalized documents are private and uncached by default. */
  readonly headers?: (request: Request) => HeadersInit
  readonly pages: Pages & Page.Coverage<Routes[number], Pages[number]>
  /** The page's HTML, with the element the screens go in. */
  readonly template: string
  /** That element, by selector. Defaults to `#view`. */
  readonly root?: string
  /** A document of the server's DOM, from the template's HTML. */
  readonly dom: (html: string) => ServerDom
  /** The HTTP status of a screen the server loaded (one of routes that read a query),
   * typed by the routes (a failure's own error), or `undefined` for the default: 200,
   * Failed 500. An address no route has is 404, one that does not decode 400, and
   * one whose data the server does not load 200, before anything loads. */
  readonly status?: (state: RouterState<TreeOf<Routes>>) => number | undefined
  readonly notFound?: OutletOptions["notFound"]
  readonly errorView?: View<ErrorViewProps<ErrorOf<TreeOf<Routes>>>>
  readonly loadingView?: OutletOptions["loadingView"]
  /** How long, from the first screen, the response waits for its late entries (60
   * seconds by default). One still loading then is not sent: the document ends, and
   * the client loads it. Twice this, the request's scope (its `requestLayer`
   * included) is closed even if nobody reads or cancels the body. */
  readonly streamTimeout?: Duration.Input
}

const DEFAULT_STREAM_TIMEOUT: Duration.Input = "60 seconds"

/** JSON that can sit in a `<script>`: what `HtmlServer.serializeState` of effect/ui does. */
export const serializePayload = (payload: ServerPayload): string =>
  JSON.stringify(Schema.encodeSync(ServerPayload)(payload)).replace(
    /[<\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )

/** A late entry's JSON, as safe in a `<script>` as the payload's. */
export const serializeLate = (entry: LateEntry): string =>
  JSON.stringify(Schema.encodeSync(LateEntry)(entry)).replace(
    /[<\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )

const defaultStatus = (state: RouterState<AnyRoute>) => {
  switch (state.screen._tag) {
    case "NotFound":
      return 404
    case "Invalid":
      return 400
    case "Failed":
      return 500
    default:
      return 200
  }
}

/**
 * A request handler that renders a route's first screen on the server: `(request) =>
 * Effect<Response>`, over the standard `Request`, `Response` and `ReadableStream` alone.
 *
 * Each request gets a router of its own: its history in memory at the request's URL,
 * an empty store, and a renderer that draws at once. The branch's guards run first (a
 * redirect is a 302). The first screen settles (its data and its views' code), and is
 * drawn into the template with the same views the client has, over the request's own
 * document. The entries of the queries it read go with it, for the client to adopt.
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
export function handler<
  const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>, Out, E, In,
>(
  options: HandlerOptions<Routes, Pages> & {
    /** Acquired per request and released after the entire response body, including streamed queries. */
    readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  },
): (request: Request) => Effect.Effect<Response, never, Exclude<AppServices<Routes>, Out> | In>
export function handler<const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
  options: HandlerOptions<Routes, Pages>,
): (request: Request) => Effect.Effect<Response, never, AppServices<Routes>>
export function handler<const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>, Out, E, In>(
  options: HandlerOptions<Routes, Pages> & { readonly requestLayer?: (request: Request) => Layer.Layer<Out, E, In> },
) {
  return (request: Request) => Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
    const scope = yield* Scope.make()
    const prepare = Effect.gen(function*() {
      // A child MemoMap can reuse its parent's Store. Private layers need a new root.
      const memo = yield* Layer.makeMemoMap
      const privateLayers = Layer.mergeAll(Navigation.layerMemory(request.url), Store.layerMemory)
      const local = yield* Layer.buildWithMemoMap(privateLayers, memo, scope)
      const reply = respond(options, request)
      if (!options.requestLayer) return yield* Effect.provide(reply, local)
      const services = yield* Layer.buildWithMemoMap(options.requestLayer(request), memo, scope).pipe(Effect.provide(local))
      return yield* Effect.provide(reply, Context.merge(services, local))
    }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(CurrentRequest, request))

    return yield* Effect.gen(function*() {
      if (request.signal.aborted) return yield* Effect.interrupt
      const reply = yield* restore(Effect.raceFirst(prepare, onAbort(request.signal)))
      const headers = new Headers(options.headers?.(request))
      if (!headers.has("cache-control")) headers.set("cache-control", "private, no-store")
      if (reply._tag === "Done") {
        headers.forEach((value, name) => reply.response.headers.set(name, value))
        yield* Scope.close(scope, Exit.void)
        return reply.response
      }
      if (!headers.has("content-type")) headers.set("content-type", "text/html; charset=utf-8")
      const body = Stream.make(reply.first).pipe(
        Stream.concat(reply.late),
        Stream.concat(Stream.make(reply.last)),
        Stream.encodeText,
        Stream.onExit((exit) => Scope.close(scope, exit)),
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
            Scope.close(scope, Exit.interrupt()),
          )),
        ),
        { uninterruptible: false },
      )
      yield* Scope.addFinalizer(scope, Effect.sync(() => backstop.interruptUnsafe()))
      return new Response(readable, { status: reply.status, headers })
    }).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))))
  })).pipe(
    Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.as(
        Effect.logError("The server could not render the page.", cause),
        new Response("Internal Server Error", { status: 500, headers: { "cache-control": "private, no-store", "content-type": "text/plain; charset=utf-8" } }),
      )),
  )
}

/** The current HTTP request, available to guards and loaders during server rendering. */
export const CurrentRequest = Context.Reference<Request | undefined>("effect-router/ServerRequest", { defaultValue: () => undefined })

const onAbort = (signal: AbortSignal) => Effect.callback<never>((resume) => {
  const abort = () => resume(Effect.interrupt)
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

/** A resource of the first screen that the server loads: a query's entry. */
interface Pending {
  readonly key: string
  readonly query: AnyRouteQuery
  readonly context: Context.Context<never>
  /** Its load, if the router started it as soon as its route's data was here: its
   * answer is the one shipped, failure included, never loaded again. */
  readonly started: Effect.Effect<Store.CacheRead, typeof LoadError.Type> | undefined
}

/** The page for a request, run in the request's scope, with its history and its store. */
/** What a handler already said holds a `Schema.Redacted`: said once each. */
const warnedFor = new WeakMap<object, Set<string>>()
const tellRedacted = (names: Array<string>) =>
  Effect.forEach(names.splice(0), (what) =>
    Effect.logWarning(`The ${what} holds a Schema.Redacted: it is never shipped from the server, and the client loads it.`), { discard: true })

const respond = <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
  options: HandlerOptions<Routes, Pages>,
  request: Request,
): Effect.Effect<Reply, Page.InvalidPages | InvalidRoutes, AppServices<Routes> | Store.Store | Navigation.Navigation | Scope.Scope> =>
  Effect.gen(function*() {
    const url = new URL(request.url)
    const render = crypto.randomUUID()
    // The session the request is for, as the app provides it (SessionIdentity.fixed, say).
    const identity = yield* (yield* SessionIdentity).current
    const views = yield* Page.table(options.routes, options.pages)
    const clientOnly = (status: number, screen: ServerPayload["screen"], routeId: string | null) =>
      done(documentOf(options.dom(options.template), {
        href: url.pathname + url.search,
        status,
        screen,
        routeId,
        rendered: false,
        render,
        identity,
        entries: [],
        pending: [],
      }))
    // Decided from the routes before anything loads: a screen whose data is not all a
    // query's could not be drawn by the client without the network, so the server
    // loads none of it (a load here would be paid and thrown away), and the client
    // loads it once. Its address is decoded, which runs no loader, for its status.
    const chain = yield* matchChain(options.routes, url)
    // The branch's guards, before the first byte and before anything loads: a redirect
    // is a 302; a refusal goes to the client, which shows it (403, or 500 for a defect).
    const initialGuards = new Map<AnyRoute, Context.Context<never>>()
    if (chain && chain.page.invalid === null) {
      // Without this fiber's Scope and span, as the router keeps them: a load they are
      // provided to runs in its own scope, under its own span.
      const app = appServices(yield* Effect.context<AppServices<Routes>>())
      const guardedBy = yield* runGuards([...chain.layouts, chain.page], url, app, undefined, (at, context) => initialGuards.set(at.route, context))
      if (guardedBy._tag === "Redirect") {
        return done(new Response(null, { status: 302, headers: { location: new URL(guardedBy.href, url).href } }))
      }
      if (guardedBy._tag === "Refused") return clientOnly(Cause.hasFails(guardedBy.cause) ? 403 : 500, "Failed", guardedBy.at.id)
    }
    // Drawn here only if each level's data can be shipped: a query's entry, or a load's
    // output with its schema (`Route.output`). Asking a load which it is runs nothing.
    // One whose schema holds a `Schema.Redacted` never leaves the server: the client
    // draws that screen and loads it.
    const redacted: Array<string> = []
    const warnRedacted = (what: string) => {
      const warned = warnedFor.get(options) ?? new Set<string>()
      warnedFor.set(options, warned)
      if (!warned.has(what)) redacted.push(what)
      warned.add(what)
    }
    const shippable = (at: NonNullable<typeof chain>["page"]): boolean => {
      const query = at.route.queryOf(at.params, url, at.search)
      const schemas = query
        ? [query.source.definition.args, query.source.definition.success, query.source.definition.error]
        : [at.route.dataSchemaOf(at.params, url, at.search)]
      if (schemas.some((schema) => schema === undefined)) return false
      if (!schemas.some((schema) => schema !== undefined && holdsRedacted(schema))) return true
      warnRedacted(query ? `query ${query.source.definition.name}` : `route ${at.route.id}`)
      return false
    }
    const byQuery = chain !== null && [...chain.layouts, chain.page].every(shippable)
    yield* tellRedacted(redacted)
    if (!chain || chain.page.invalid !== null || !byQuery) {
      const status = !chain ? 404 : chain.page.invalid !== null ? 400 : 200
      return clientOnly(status, !chain ? "NotFound" : chain.page.invalid !== null ? "Invalid" : "Loading", chain?.page.route.id ?? null)
    }
    // Draws at once, once the views' code is here: a lazy view loads before the commit.
    const renderer: Renderer.RendererShape = { show: (_, apply) => apply, prepare: views.prepare }
    // The resources that are queries start as soon as their route's data is here,
    // beside a slower layout: whatever is fresh when the screen is drawn goes with it.
    const started = new Map<string, Effect.Effect<Store.CacheRead, typeof LoadError.Type>>()
    // What each load that says its output's schema read: its output lasts no longer.
    const reads = new Map<string, ReadonlySet<string>>()
    const router = yield* Router.make({
      routes: options.routes,
      resources: false,
      initialGuards,
      onResourceStarted: (key, answer) => started.set(key, answer),
      onDataRead: (key, keys) => reads.set(key, keys),
    }).pipe(
      Effect.provideService(Renderer.Renderer, renderer),
    )
    yield* router.firstScreen
    const state = router.snapshot()
    const screen = state.screen
    // The state the router keeps, read typed by the routes it was built with.
    const status = options.status?.(unsafeCoerce<RouterState<TreeOf<Routes>>>(state)) ?? defaultStatus(state)
    // Every route of the screen reads a query (decided above): drawn if it is Ready.
    const drawable = screen._tag === "Ready"
    const branch = [...chain.layouts, chain.page]

    // Only the entries this screen reads, each encoded with its own query's JSON codec
    // and with the time it may still be used: nothing else the store holds goes out.
    const entries: Array<ShippedEntry> = []
    const ship = Effect.fnUntraced(function*(key: string, query: AnyRouteQuery) {
      const held = router.store.peek(key, Number.POSITIVE_INFINITY)
      const lifetime = yield* router.store.lifetime(key)
      if (!held || !lifetime || entries.some((entry) => entry.key === key)) return
      const value = yield* Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(held.data))
      if (Option.isSome(value)) {
        entries.push({ key, query: query.source.definition.name, lifetime, result: { _tag: "Success", value: value.value } })
      }
    })
    // A load's output: only it, encoded with its own schema (never what it read on the
    // way), for no longer than the shortest-lived of the queries it read.
    const shipOutput = Effect.fnUntraced(function*(key: string, routeId: string, schema: Schema.Codec<unknown, unknown>) {
      const held = router.store.peek(key, Number.POSITIVE_INFINITY)
      const own = yield* router.store.lifetime(key)
      if (!held || !own || entries.some((entry) => entry.key === key)) return
      let lifetime = own
      for (const read of reads.get(key) ?? []) {
        const theirs = yield* router.store.lifetime(read)
        if (theirs) lifetime = shorter(lifetime, theirs)
      }
      const value = yield* Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(held.data))
      if (Option.isSome(value)) {
        entries.push({ key, query: outputOf(routeId), lifetime, result: { _tag: "Success", value: value.value } })
      }
    })
    for (const at of branch) {
      const query = at.route.queryOf(at.params, url, at.search)
      if (query) yield* ship(at.route.keyOf(at.params, url, at.search), query)
      const schema = at.route.dataSchemaOf(at.params, url, at.search)
      if (schema) yield* shipOutput(at.route.keyOf(at.params, url, at.search), at.route.id, schema)
    }

    // Its resources that are queries: shipped now if the store holds them fresh, or
    // loaded here and sent later. A resource that is an Effect is the client's.
    const pending: Array<Pending> = []
    if (screen._tag === "Ready") {
      const dataOf = (i: number) => i < screen.layouts.length ? screen.layouts[i]!.data : screen.data
      for (const [i, at] of branch.entries()) {
        for (const resource of Object.values(at.route.resourcesOf({ data: dataOf(i), params: at.params, search: at.search }))) {
          if (!isRouteQuery(resource)) continue
          const definition = resource.source.definition
          if ([definition.args, definition.success, definition.error].some(holdsRedacted)) {
            warnRedacted(`query ${definition.name}`)
            continue
          }
          const encodedKey = yield* Effect.option(Query.entryKey(resource.source.definition, resource.args))
          if (Option.isNone(encodedKey)) continue
          const key = encodedKey.value
          if (pending.some((one) => one.key === key) || entries.some((entry) => entry.key === key)) continue
          if (router.store.peek(key, resource.source.definition.staleMillis)?.stale === false) yield* ship(key, resource)
          else pending.push({ key, query: resource, context: initialGuards.get(at.route)!, started: started.get(key) })
        }
      }
    }

    yield* tellRedacted(redacted)

    const payload = (rendered: boolean): ServerPayload => ({
      render,
      identity,
      href: screen.href,
      status,
      screen: screen._tag,
      routeId: screen.routeId,
      rendered,
      entries,
      pending: pending.map(({ key, query }) => ({ key, query: query.source.definition.name })),
    })

    // The app's server DOM (linkedom in the demo): provisional, see NOTES.md (linkedom).
    const dom = options.dom(options.template)
    const root = dom.document.querySelector<HTMLElement>(options.root ?? "#view")
    const outletOptions: OutletOptions = {
      notFound: options.notFound ?? defaults.notFound,
      errorView: unsafeCoerce<OutletOptions["errorView"]>(options.errorView ?? defaults.errorView),
      loadingView: options.loadingView ?? defaults.loadingView,
    }
    // Drawn and read in one go, the outlet mounted in a scope of its own: its unmount
    // empties the element, so the HTML is read before. The views draw with this
    // request's own document (`ViewTools.document`), never the global scope's, so
    // requests drawn at once never share one. A view that throws is a defect, and the
    // client draws that screen instead.
    const draw = (into: HTMLElement) =>
      Effect.scoped(Effect.map(
        Outlet.mount(router, into, views, { ...outletOptions, document: dom.document, base: url }),
        () => into.innerHTML,
      ))
    const drawn = root && drawable ? yield* Effect.exit(draw(root)) : null
    const rendered = drawn !== null && Exit.isSuccess(drawn)
    if (root) root.innerHTML = rendered ? drawn.value : ""
    if (drawn !== null && Exit.isFailure(drawn)) {
      yield* Effect.logWarning("The screen could not be drawn on the server; the client draws it.", drawn.cause)
    }
    if (pending.length === 0) return done(documentOf(dom, payload(rendered)))

    // The queue the late entries go to, first in the body, so it is there before any of them.
    const queue = dom.document.createElement("script")
    queue.textContent = lateQueueScript
    dom.document.body.prepend(queue)
    const whole = documentHtml(dom, payload(rendered))
    const end = whole.lastIndexOf("</body>")
    // Started now, in the request's scope: not when the client reads that far. Each is
    // sent as it ends, in the order they end.
    const requestScope = yield* Scope.Scope
    const loads = yield* Effect.forEach(pending, (one) => Effect.forkIn(lateEntry(one, render, identity, router.store), requestScope))
    // The stream's deadline, from now: whether or not anyone reads yet. An entry still
    // loading then is left to the client; the load ends with the request's scope, once
    // the document has ended.
    const expired = yield* Deferred.make<void>()
    yield* Effect.forkIn(
      Effect.andThen(Effect.sleep(options.streamTimeout ?? DEFAULT_STREAM_TIMEOUT), Deferred.succeed(expired, undefined)),
      requestScope,
    )
    const late = Stream.fromIterable(loads).pipe(
      Stream.mapEffect((fiber) =>
        Effect.raceFirst(
          Fiber.join(fiber),
          Effect.as(Effect.andThen(Deferred.await(expired), Effect.logWarning("A streamed query outlived streamTimeout; the client loads it.")), ""),
        ), { concurrency: "unbounded", unordered: true }),
      Stream.filter((chunk) => chunk !== ""),
    )
    return {
      _tag: "Streamed",
      status,
      first: whole.slice(0, end),
      late,
      last: `<script>self.${LATE_QUEUE}.end()</script>${whole.slice(end)}`,
    } satisfies Reply
  })

/**
 * One late entry, loaded through the request's store, as the scripts that hand it to
 * the page's queue: its result encoded with its query's JSON codecs, success or typed
 * error, with the time it may still be used. A defect, or a value that does not
 * encode, sends nothing: the client loads it, once the response has ended.
 */
const lateEntry = (pending: Pending, render: string, identity: string, store: Store.StoreShape) =>
  Effect.gen(function*() {
    const { key, query } = pending
    const definition = query.source.definition
    const fetcher = yield* unsafeCoerce<Effect.Effect<Query.Fetcher<unknown, unknown, unknown>>>(query.source)
    const read = yield* Effect.exit(pending.started
      ? pending.started.pipe(Effect.catchTags({
        LoadFailed: (failure) => Effect.fail(failure.error),
        LoadDefect: (defect) => Effect.failCause(defect.cause),
      }))
      : Query.read(definition, query.args, fetcher))
    if (Exit.isSuccess(read) && !read.value.keep) return ""
    if (Exit.isFailure(read) && !Cause.hasFails(read.cause)) return yield* Effect.failCause(read.cause)
    const failure = Exit.isFailure(read) ? Cause.findError(read.cause) : null
    // None for what cannot be sent: a value its codec does not encode, a defect, or an
    // interruption. The client loads it.
    const result: Effect.Effect<Option.Option<ShippedEntry["result"]>> = Exit.isSuccess(read)
      ? Effect.option(Effect.map(
        Schema.encodeUnknownEffect(Schema.toCodecJson(definition.success))(read.value.data),
        (value) => ({ _tag: "Success" as const, value }),
      ))
      : failure !== null && Result.isSuccess(failure)
      ? Effect.option(Effect.map(
        Schema.encodeUnknownEffect(Schema.toCodecJson(definition.error))(failure.success),
        (error) => ({ _tag: "Failure" as const, error }),
      ))
      : Effect.succeedNone
    const encoded = yield* result
    if (Option.isNone(encoded)) return ""
    const lifetime = (yield* store.lifetime(key)) ?? { freshFor: 0, usableFor: 0 }
    const entry: LateEntry = { render, identity, entry: { key, query: definition.name, lifetime, result: encoded.value } }
    return `<script type="application/json" data-router-late>${serializeLate(entry)}</script>` +
      `<script>self.${LATE_QUEUE}.take(document.currentScript)</script>`
  }).pipe(
    Effect.provide(pending.context),
    Effect.provideService(Store.Store, store),
    Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause)
      ? Effect.interrupt
      : Effect.as(Effect.logWarning("A streamed query could not be shipped.", cause), "")),
  )

/** The template, with the payload in its script, as HTML. */
const documentHtml = (dom: ServerDom, payload: ServerPayload) => {
  const script = dom.document.createElement("script")
  script.type = "application/json"
  script.id = PAYLOAD_ID
  script.textContent = serializePayload(payload)
  dom.document.body.append(script)
  return `<!doctype html>\n${dom.document.documentElement.outerHTML}`
}

/** The template, with the payload in its script: the response's whole document. */
const documentOf = (dom: ServerDom, payload: ServerPayload, status = payload.status) =>
  new Response(documentHtml(dom, payload), { status, headers: { "content-type": "text/html; charset=utf-8" } })

export const ServerRouter = { handler, CurrentRequest }
