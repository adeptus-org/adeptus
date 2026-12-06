import { Cause, Effect, Exit, Layer, Option, Schema } from "effect"
import { Router } from "../core/Router"
import type { RouterState } from "../core/Router"
import { matchChain, runGuards } from "../core/Route"
import type { AnyRoute, ErrorOf } from "../core/Route"
import * as Renderer from "../core/Renderer"
import * as Store from "../core/Store"
import { PAYLOAD_ID, ServerPayload, ShippedEntry } from "../core/ServerPayload"
import { SessionIdentity } from "../core/Session"
export { PAYLOAD_ID, ServerPayload, ShippedEntry }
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

/** What the views and the outlet read from the global scope: the server's DOM, while it draws. */
const GLOBALS = [
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLFormElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "DocumentFragment",
  "Comment",
  "Text",
  "Event",
  "CustomEvent",
  "location",
] as const

/**
 * Makes the global scope the server's DOM while `draw` runs, and puts it back: the
 * views are the client's, and name `document` as the browser has it. Drawing is
 * synchronous, so no other request's render sees them.
 */
const withGlobals = <A>(dom: ServerDom, url: URL, draw: () => A): A => {
  const saved = GLOBALS.map((name) => [name, Reflect.getOwnPropertyDescriptor(globalThis, name)] as const)
  for (const name of GLOBALS) {
    Reflect.defineProperty(globalThis, name, {
      value: name === "location" ? url : Reflect.get(dom, name),
      configurable: true,
      writable: true,
    })
  }
  const restore = () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Reflect.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
  const result = Option.liftThrowable(draw)()
  restore()
  return Option.getOrThrowWith(result, () => new Error("The screen could not be drawn on the server."))
}

/** JSON that can sit in a `<script>`: what `HtmlServer.serializeState` of effect/ui does. */
export const serializePayload = (payload: ServerPayload): string =>
  JSON.stringify(Schema.encodeSync(ServerPayload)(payload)).replace(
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
 * Effect<Response>`, over the standard `Request` and `Response` alone.
 *
 * Each request gets a router of its own: its history in memory at the request's URL,
 * an empty store, and a renderer that draws at once. The first
 * screen settles (its data and its views' code), and is drawn into the template
 * with the same views the client has, over the server's DOM. Its resources are left
 * to the client. The entries of the queries it read go with it, for the client to adopt.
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
    const url = new URL(request.url)
    const render = crypto.randomUUID()
    // The session the request is for, as the app provides it (SessionIdentity.fixed, say).
    const identity = yield* (yield* SessionIdentity).current
    const views = yield* Page.table(options.routes, options.pages)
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
        return new Response(null, { status: 302, headers: { location: new URL(guardedBy.href, url).href } })
      }
      if (guardedBy._tag === "Refused") {
        return documentOf(options.dom(options.template), {
          href: url.pathname + url.search,
          status: Cause.hasFails(guardedBy.cause) ? 403 : 500,
          screen: "Failed",
          routeId: guardedBy.at.id,
          rendered: false,
          render,
          identity,
          entries: [],
        })
      }
    }
    // Asking a load which query it reads builds a description, and runs nothing.
    const byQuery = chain !== null &&
      [...chain.layouts, chain.page].every((at) => at.route.queryOf(at.params, url, at.search) !== null)
    if (!chain || chain.page.invalid !== null || !byQuery) {
      const status = !chain ? 404 : chain.page.invalid !== null ? 400 : 200
      return documentOf(options.dom(options.template), {
        href: url.pathname + url.search,
        status,
        screen: !chain ? "NotFound" : chain.page.invalid !== null ? "Invalid" : "Loading",
        routeId: chain?.page.route.id ?? null,
        rendered: false,
        render,
        identity,
        entries: [],
      })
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
    if (redirected !== null) return new Response(null, { status: 302, headers: { location: new URL(redirected, url).href } })
    const state = router.snapshot()
    const screen = state.screen
    // The state the router keeps, read typed by the routes it was built with.
    const status = options.status?.(unsafeCoerce<RouterState<TreeOf<Routes>>>(state)) ?? defaultStatus(state)
    // Every route of the screen reads a query (decided above): drawn if it is Ready.
    const drawable = screen._tag === "Ready"
    // Only the entries this screen reads, each encoded with its own query's JSON codec:
    // nothing else the store holds goes to the page.
    const entries: Array<ShippedEntry> = []
    for (const at of [...chain.layouts, chain.page]) {
      const query = at.route.queryOf(at.params, url, at.search)
      const key = at.route.keyOf(at.params, url, at.search)
      const held = router.store.peek(key, Number.POSITIVE_INFINITY)
      if (!query || !held || entries.some((entry) => entry.key === key)) continue
      const value = yield* Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(held.data))
      if (Option.isSome(value)) {
        entries.push({ key, query: query.source.definition.name, result: { _tag: "Success", value: value.value } })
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
    // empties the element, so the HTML is read before. A view that throws is a defect,
    // and the client draws that screen instead. Run synchronously, since the globals
    // are the server DOM's only while it runs (see `withGlobals`), but with this
    // request's own context: its Logger, Tracer, current span and services.
    const context = yield* Effect.context<never>()
    const draw = (into: HTMLElement) =>
      Effect.sync(() =>
        withGlobals(dom, url, () =>
          Effect.runSyncWith(context)(
            Effect.scoped(Effect.map(Outlet.mount(router, into, views, outletOptions), () => into.innerHTML)),
          ))
      )
    const drawn = root && drawable ? yield* Effect.exit(draw(root)) : null
    const rendered = drawn !== null && Exit.isSuccess(drawn)
    if (root) root.innerHTML = rendered ? drawn.value : ""
    if (drawn !== null && Exit.isFailure(drawn)) {
      yield* Effect.logWarning("The screen could not be drawn on the server; the client draws it.", drawn.cause)
    }
    return documentOf(dom, payload(rendered))
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(Navigation.layerMemory(request.url), Store.layerMemory)),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("The server could not render the page.", cause),
        new Response("Internal Server Error", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } }),
      )
    ),
  )

/** The template, with the payload in its script: the response's document. */
const documentOf = (dom: ServerDom, payload: ServerPayload, status = payload.status) => {
  const script = dom.document.createElement("script")
  script.type = "application/json"
  script.id = PAYLOAD_ID
  script.textContent = serializePayload(payload)
  dom.document.body.append(script)
  return new Response(`<!doctype html>\n${dom.document.documentElement.outerHTML}`, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  })
}

export const ServerRouter = { handler }
