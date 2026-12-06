import { Cause, Effect, Exit, Fiber, Layer, Option, Result, Schema, Scope, Stream } from "effect"
import { Router } from "../core/Router"
import type { RouterState } from "../core/Router"
import { matchChain, runGuards } from "../core/Route"
import type { AnyRoute, ErrorOf } from "../core/Route"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { LATE_QUEUE, LateEntry, lateQueueScript, PAYLOAD_ID, ServerPayload, ShippedEntry } from "../core/ServerPayload"
import { SessionIdentity } from "../core/Session"
import * as Query from "../core/Query"
import { isRouteQuery } from "../core/RouteQuery"
import type { AnyRouteQuery } from "../core/RouteQuery"
export { LateEntry, PAYLOAD_ID, ServerPayload, ShippedEntry }
import { unsafeCoerce } from "../core/coerce"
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
}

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
export const handler = <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
  options: HandlerOptions<Routes, Pages>,
) =>
(request: Request): Effect.Effect<Response, never, AppServices<Routes>> =>
  Effect.gen(function*() {
    // The request's scope: its history, its store and every load started for it. It
    // lasts as long as the response's body, not only until the response is made.
    const scope = yield* Scope.make()
    const built = yield* Layer.buildWithScope(Layer.mergeAll(Navigation.layerMemory(request.url), Store.layerMemory), scope)
    const reply = yield* respond(options, request).pipe(
      Effect.provide(built),
      Effect.provideService(Scope.Scope, scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    )
    if (reply._tag === "Done") {
      yield* Scope.close(scope, Exit.void)
      return reply.response
    }
    // Streamed: the first screen at once, each late entry as it is loaded, then the end.
    const aborted = Effect.callback<void>((resume) => {
      if (request.signal.aborted) return resume(Effect.void)
      request.signal.addEventListener("abort", () => resume(Effect.void), { once: true })
    })
    const body = Stream.make(reply.first).pipe(
      Stream.concat(reply.late),
      Stream.concat(Stream.make(reply.last)),
      Stream.interruptWhen(aborted),
      Stream.encodeText,
      Stream.ensuring(Scope.close(scope, Exit.void)),
    )
    const readable = yield* Stream.toReadableStreamEffect(body).pipe(Effect.provide(built))
    return new Response(readable, { status: reply.status, headers: { "content-type": "text/html; charset=utf-8" } })
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("The server could not render the page.", cause),
        new Response("Internal Server Error", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } }),
      )
    ),
  )

/** A response made whole, or a first screen whose late entries follow it. */
type Reply =
  | { readonly _tag: "Done"; readonly response: Response }
  | {
    readonly _tag: "Streamed"
    readonly status: number
    /** The document up to the end of its body. */
    readonly first: string
    /** Each late entry's scripts, as it is loaded. */
    readonly late: Stream.Stream<string, never, any>
    /** The end of the queue, and of the document. */
    readonly last: string
  }

const done = (response: Response): Reply => ({ _tag: "Done", response })

/** A resource of the first screen that the server loads: a query's entry. */
interface Pending {
  readonly key: string
  readonly query: AnyRouteQuery
}

/** The page for a request, run in the request's scope, with its history and its store. */
const respond = <const Routes extends ReadonlyArray<AnyRoute>, const Pages extends ReadonlyArray<Page.Any>>(
  options: HandlerOptions<Routes, Pages>,
  request: Request,
): Effect.Effect<Reply, Page.InvalidPages, AppServices<Routes> | Store.Store | Navigation.Navigation | Scope.Scope> =>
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
    if (chain && chain.page.invalid === null) {
      const app = yield* Effect.context<AppServices<Routes>>()
      const guardedBy = yield* runGuards([...chain.layouts, chain.page], url, app)
      if (guardedBy._tag === "Redirect") {
        return done(new Response(null, { status: 302, headers: { location: new URL(guardedBy.href, url).href } }))
      }
      if (guardedBy._tag === "Refused") return clientOnly(Cause.hasFails(guardedBy.cause) ? 403 : 500, "Failed", guardedBy.at.id)
    }
    // Asking a load which query it reads builds a description, and runs nothing.
    const byQuery = chain !== null &&
      [...chain.layouts, chain.page].every((at) => at.route.queryOf(at.params, url, at.search) !== null)
    if (!chain || chain.page.invalid !== null || !byQuery) {
      const status = !chain ? 404 : chain.page.invalid !== null ? 400 : 200
      return clientOnly(status, !chain ? "NotFound" : chain.page.invalid !== null ? "Invalid" : "Loading", chain?.page.route.id ?? null)
    }
    // Draws at once, once the views' code is here: a lazy view loads before the commit.
    const renderer: Renderer.RendererShape = { show: (_, apply) => apply, prepare: views.prepare }
    const router = yield* Router.make({ routes: options.routes, resources: false }).pipe(
      Effect.provideService(Renderer.Renderer, renderer),
    )
    yield* router.firstScreen
    // Led elsewhere by a guard as the router decided (they ran above too: a guard runs
    // once more here, before the data it guards).
    const redirected = router.redirected()
    if (redirected !== null) return done(new Response(null, { status: 302, headers: { location: new URL(redirected, url).href } }))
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
    for (const at of branch) {
      const query = at.route.queryOf(at.params, url, at.search)
      if (query) yield* ship(at.route.keyOf(at.params, url, at.search), query)
    }

    // Its resources that are queries: shipped now if the store holds them fresh, or
    // loaded here and sent later. A resource that is an Effect is the client's.
    const pending: Array<Pending> = []
    if (screen._tag === "Ready") {
      const dataOf = (i: number) => i < screen.layouts.length ? screen.layouts[i]!.data : screen.data
      for (const [i, at] of branch.entries()) {
        for (const resource of Object.values(at.route.resourcesOf({ data: dataOf(i), params: at.params, search: at.search }))) {
          if (!isRouteQuery(resource)) continue
          const key = Query.keyOf(resource.source.definition, resource.args)
          if (key === null || pending.some((one) => one.key === key) || entries.some((entry) => entry.key === key)) continue
          if (router.store.peek(key, resource.source.definition.staleMillis)?.stale === false) yield* ship(key, resource)
          else pending.push({ key, query: resource })
        }
      }
    }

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
    const late = Stream.fromIterable(loads).pipe(
      Stream.mapEffect(Fiber.join, { concurrency: "unbounded", unordered: true }),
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
    const read = yield* Effect.exit(Query.read(definition, query.args, fetcher))
    const failure = Exit.isFailure(read) ? Cause.findError(read.cause) : null
    const result: Effect.Effect<ShippedEntry["result"], unknown> = Exit.isSuccess(read)
      ? Effect.map(
        Schema.encodeUnknownEffect(Schema.toCodecJson(definition.success))(read.value.data),
        (value) => ({ _tag: "Success" as const, value }),
      )
      : failure !== null && Result.isSuccess(failure)
      ? Effect.map(
        Schema.encodeUnknownEffect(Schema.toCodecJson(definition.error))(failure.success),
        (error) => ({ _tag: "Failure" as const, error }),
      )
      // A defect, or an interruption: nothing is sent, and the client loads it.
      : Effect.fail("not shipped")
    const encoded = yield* Effect.option(result)
    if (Option.isNone(encoded)) return ""
    const lifetime = (yield* store.lifetime(key)) ?? { freshFor: 0, usableFor: 0 }
    const entry: LateEntry = { render, identity, entry: { key, query: definition.name, lifetime, result: encoded.value } }
    return `<script type="application/json" data-router-late>${serializeLate(entry)}</script>` +
      `<script>self.${LATE_QUEUE}.take(document.currentScript)</script>`
  }).pipe(Effect.provideService(Store.Store, store), Effect.catchCause(() => Effect.succeed("")))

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

export const ServerRouter = { handler }
