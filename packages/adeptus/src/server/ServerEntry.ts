import { Effect, Layer, ManagedRuntime, Option } from "effect"
import type { HttpRouter } from "effect/http"
import type { Loads } from "../core/loads/Loads"
import type { Bindable } from "../core/query/QueryEndpoint"
import type { AnyRoute, AsLayout } from "../core/route/Route"
import * as Session from "../core/Session"
import type { Definition } from "../dom/Definition"
import type { ViewRenderer } from "../dom/DomView"
import * as Templates from "../renderer/template"
import { requireEveryForm, type ActionNeeds, type Binding } from "./Actions"
import { DocumentShell, marked, type Shell } from "./document/Shell"
import * as KeptDocuments from "./document/KeptDocuments"
import type { HandlerOptions } from "./HandlerOptions"
import { defaultPrefixes } from "../host/Dispatch"
import { matchesPrefix } from "../host/Prefix"
import { HttpEndpoints, endpoints, type RouteInput, type RouteNeeds } from "./http/Endpoints"
import type { Authorize } from "./http/QueryRoute"
import type { Built } from "./RequestContext"
import { appHandlers } from "./ServerRoutes"

type Platform = Session.SessionIdentity | ViewRenderer
type Queries = ReadonlyArray<Bindable<unknown, unknown>>
type Actions = ReadonlyArray<Binding<unknown>>
type QueryNeeds<T> = T extends Bindable<infer _E, infer R> ? R : never
type QueryError<T> = T extends Bindable<infer E, infer _R> ? E : never

/** Built for each request, over the request's own services and the application's. */
type RequestLayer<R, A> = (request: Request) => Layer.Layer<R, unknown, Built | Platform | A>
type RequestServices<R, A> = [Exclude<R, Built | Platform | A>] extends [never]
  ? { readonly requestLayer?: RequestLayer<never, A> }
  : { readonly requestLayer: RequestLayer<Exclude<R, Built | Platform | A>, A> }

/** Built once, on the entry's first request, and released by its `dispose`. */
interface AppServices<A> {
  /** Services shared by one server entry: a database pool, an HTTP client, the
   * app's Logger or Tracer. Every request, its `requestLayer` and the framework's own
   * logs run with them. A Layer the `requestLayer` shares with it is not built again. */
  readonly appLayer?: Layer.Layer<A, unknown, never>
}

type Needs<Routes, Reads, PR, QR, B extends Actions> = Reads | PR | ActionNeeds<Routes, B[number]> | QR

type Options<Routes extends AnyRoute, QE, QR, B extends Actions, QA, HR> = Omit<
  HandlerOptions<Routes, unknown, Loads>,
  "actions" | "appMemoMap"
> & {
  /** Native Effect HttpRouter routes. Exact query paths take precedence. */
  readonly routes?:
    | (Layer.Layer<never, unknown, HR> & {
        readonly "Provide route registration services with Layer.provide or read them inside the handler"?: never
      })
    | undefined
  /** URL spaces owned by the HTTP router, including its 404s. Defaults to /api and /_data. */
  readonly apiPrefixes?: ReadonlyArray<string> | undefined
  /** Explicitly expose these query contracts at their exact paths. */
  readonly queries?: ReadonlyArray<Bindable<QE, QR>>
  /** Decide who may read each of `queries` before it runs: a typed failure is a 403.
   * Endpoints have no route, so no route guard runs for them. */
  readonly authorizeQuery?: Authorize<QA>
  /** Bind form actions to their implementation on the server. */
  readonly actions?: B
  /** Refuse to start when a form declared in a page's `actions` object has no binding in
   * `actions`: its native POST would answer 404. Every server entry the plugin generates sets it. */
  readonly requireEveryForm?: boolean
  /** Keep in memory, between requests, the documents whose headers say anyone may keep
   * them (`public` with `s-maxage` or `max-age`, from `headers`): each is served while
   * fresh, and while within its `stale-while-revalidate` it is served stale and drawn
   * again behind it. `revalidate(paths)`, or `KeptDocuments` in an action, forgets them
   * at once. None are kept by default. */
  readonly keepDocuments?: KeptDocuments.MemoryOptions
}

/** Type a standalone configuration with ServerEntryOptions<typeof app, typeof queries, typeof actions, AppServices>.
 *
 * @since 0.1.0
 * @category Server
 */
export type ServerEntryOptions<
  App,
  Q extends Queries = readonly [],
  B extends Actions = readonly [],
  A = never,
  QA = never,
  HR extends RouteInput = HttpRouter.HttpRouter,
> =
  App extends Definition<infer Routes, infer _Services, infer Reads, infer PR, infer Layouts, infer _Self>
    ? Options<Routes | AsLayout<Layouts>, QueryError<Q[number]>, QueryNeeds<Q[number]>, B, QA, HR> &
        AppServices<A> &
        RequestServices<Needs<Routes, Reads, PR, QueryNeeds<Q[number]> | QA | RouteNeeds<HR>, B>, A>
    : never

type HttpServices<HTTP> = RouteNeeds<Layer.Services<Extract<HTTP, Layer.Any>>>

/** `"ok"` when what an app's pages, queries `Q`, actions `B` and HTTP routes read on the server is
 * built by each request or `Provided`; otherwise a type naming the services missing. The
 * entry `adeptus sync` writes checks it before its `createServerEntry` call, so `tsc`
 * names them instead of printing the options' whole type.
 *
 * @since 0.2.0
 * @category Server
 */
export type ServerCheck<App, Q extends Queries, B extends Actions, Provided, HTTP = never> =
  App extends Definition<infer Routes, infer _Services, infer Reads, infer PR, infer _Layouts, infer _Self>
    ? [
        Exclude<Needs<Routes, Reads, PR, QueryNeeds<Q[number]> | HttpServices<HTTP>, B>, Built | Platform | Provided>,
      ] extends [never]
      ? "ok"
      : {
          readonly "These services have no Layer on the server. Provide them with appLayer or services in src/app.server.ts": Exclude<
            Needs<Routes, Reads, PR, QueryNeeds<Q[number]> | HttpServices<HTTP>, B>,
            Built | Platform | Provided
          >
        }
    : never

/** What a server entry gives its host (`serve`, `createWorker`, the Vite dev server):
 * `handleRequest` answers forms, queries and HTTP routes, `render` draws a document
 * into the HTML template, `revalidate` forgets kept documents, and `dispose` releases
 * the application's services.
 *
 * @since 0.1.0
 * @category Server
 */
export interface ServerEntry {
  readonly apiPrefixes: ReadonlyArray<string>
  /** The path patterns of the app pages: a host refuses to start if an endpoint prefix shadows one. */
  readonly pages: ReadonlyArray<string>
  readonly render: (request: Request, template: string) => Promise<Response>
  readonly handleRequest: (request: Request, template?: () => Promise<string>) => Promise<Response> | undefined
  /** Forgets the kept documents of these paths (`keepDocuments`): the next request for
   * one draws it anew. */
  readonly revalidate: (paths: ReadonlyArray<string>) => Promise<void>
  /** Releases the application's services once the host has drained its requests. */
  readonly dispose: () => Promise<void>
}

const defaults = /*#__PURE__*/ Layer.merge(Session.anonymous, Templates.layer)

/** The document shell a refused form's page is drawn in, read only when one is: none
 * when the host gives no template, or one without the marks a document needs. */
const shellOf = (template: (() => Promise<string>) | undefined): Effect.Effect<Option.Option<Shell>> =>
  Option.match(Option.fromUndefinedOr(template), {
    onNone: () => Effect.succeedNone,
    onSome: (read) =>
      Effect.promise(read).pipe(
        Effect.flatMap((html) => Effect.fromResult(marked(html))),
        Effect.asSome,
        Effect.catchCause((cause) =>
          Effect.as(
            Effect.logWarning("The document shell could not be read for a refused form; its form page answers.", cause),
            Option.none<Shell>(),
          ),
        ),
      ),
  })

interface Placed {
  readonly role: "Page" | "Layout"
  readonly path: string
  readonly children: ReadonlyArray<Placed>
}

/** The path pattern of every page, those inside layouts included. */
const pagesOf = (routes: ReadonlyArray<Placed>): ReadonlyArray<string> =>
  routes.flatMap((route) => (route.role === "Layout" ? pagesOf(route.children) : [route.path]))

// The request's built-in services and the application's are already available to this layer.
function services<R, A>(options: RequestServices<R, A> | undefined): RequestLayer<R, A>
function services(options?: { readonly requestLayer?: RequestLayer<never, unknown> }): RequestLayer<never, unknown> {
  return options?.requestLayer ?? (() => Layer.empty)
}

// Without an `appLayer`, the application provides nothing of its own.
function appServices<A>(options: AppServices<A> | undefined): Layer.Layer<A, unknown>
function appServices(options?: AppServices<never>) {
  return options?.appLayer ?? Layer.empty
}

type Config<
  Routes extends AnyRoute,
  Layouts extends AnyRoute,
  Reads,
  PR,
  QE,
  QR,
  B extends Actions,
  A,
  QA,
  HR,
> = Options<Routes | AsLayout<Layouts>, QE, QR, B, QA, HR> &
  AppServices<A> &
  RequestServices<Needs<Routes, Reads, PR, QR | QA | RouteNeeds<HR>, B>, A>

type EntryOptions<
  Routes extends AnyRoute,
  Layouts extends AnyRoute,
  Reads,
  PR,
  Q extends Queries,
  B extends Actions,
  A,
  QA,
  HR,
> = Omit<Config<Routes, Layouts, Reads, PR, QueryError<Q[number]>, QueryNeeds<Q[number]>, B, A, QA, HR>, "queries"> & {
  readonly queries?: Q
}

/** A Fetch-compatible entry for template pages. Query and form requests run
 * before the host reads the HTML shell, with their own request services.
 *
 * Pass an Effect HttpRouter layer as `routes`. Exact query paths take precedence.
 * HTTP paths under `apiPrefixes` belong to Effect, including unknown paths.
 * Outside those prefixes the app handles form submissions and documents.
 *
 * Services have two lifetimes. `appLayer` is built once, on the first request, and
 * released by `dispose`. `requestLayer` is built for each request over the request's
 * store and history and the application's services, and released after its response
 * body ends. In Vite dev, a replacement entry can build its own `appLayer`
 * while the old entry still serves open responses.
 *
 * @example
 * ```ts
 * import { createServerEntry } from "@adeptus/core/server"
 * import { App, Page } from "@adeptus/core/web"
 * import { Effect } from "effect"
 *
 * const home = Page.define({
 *   path: "/",
 *   load: () => Effect.succeed("Home"),
 *   view: (page, { el }) => el("h1", {}, page.data),
 * })
 * const app = App.define({ pages: [home] })
 *
 * export const { apiPrefixes, pages, render, handleRequest, revalidate, dispose } = createServerEntry(app)
 * ```
 *
 * @since 0.1.0
 * @category Server
 */
export function createServerEntry<
  Routes extends AnyRoute,
  Services,
  Reads extends Built | Platform,
  PR extends Built | Platform,
  Layouts extends AnyRoute,
  Self,
>(app: Definition<Routes, Services, Reads, PR, Layouts, Self>): ServerEntry
// Contextually type request-only callbacks without assuming an app service.
export function createServerEntry<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  const Q extends Queries = readonly [],
  const B extends Actions = readonly [],
  QA = never,
  HR extends RouteInput = HttpRouter.HttpRouter,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: { readonly appLayer?: never } & EntryOptions<Routes, Layouts, Reads, PR, Q, B, never, QA, HR>,
): ServerEntry
// Infer A from the inline Layer before checking what remains for each request.
export function createServerEntry<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  A,
  const Q extends Queries = readonly [],
  const B extends Actions = readonly [],
  QA = never,
  HR extends RouteInput = HttpRouter.HttpRouter,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: Required<AppServices<A>> & EntryOptions<Routes, Layouts, Reads, PR, Q, B, A, QA, HR>,
): ServerEntry
// Keep the general signature last for forwarded options and Parameters<typeof createServerEntry>.
export function createServerEntry<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  const Q extends Queries = readonly [],
  const B extends Actions = readonly [],
  A = never,
  QA = never,
  HR extends RouteInput = HttpRouter.HttpRouter,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: EntryOptions<Routes, Layouts, Reads, PR, Q, B, A, QA, HR>,
): ServerEntry
export function createServerEntry<
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  QE,
  QR,
  const B extends Actions,
  A,
  QA,
  HR extends RouteInput,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options?: Config<Routes, Layouts, Reads, PR, QE, QR, B, A, QA, HR>,
): ServerEntry {
  type Required = Needs<Routes, Reads, PR, QR | QA | RouteNeeds<HR>, B>
  const requestLayer = services<Required, A>(options)
  const kept = Option.match(Option.fromUndefinedOr(options?.keepDocuments), {
    onNone: () => Layer.empty,
    onSome: KeptDocuments.memory,
  })
  const appMemoMap = Layer.makeMemoMapUnsafe()
  const base = Layer.mergeAll(appServices<A>(options), defaults, kept)
  const prefixes = options?.routes ? (options.apiPrefixes ?? defaultPrefixes) : []
  const runtime = ManagedRuntime.make(
    endpoints<Required, A | Platform>(options?.routes, appMemoMap, options?.cache, requestLayer).pipe(
      Layer.provideMerge(base),
    ),
    { memoMap: appMemoMap },
  )
  if (options?.requireEveryForm === true) requireEveryForm(app.tree, options.actions ?? [])
  // Keep exact query paths and form handling independent of optional HTTP routes.
  const served = appHandlers(app, { ...options, requestLayer, appMemoMap: runtime.memoMap })
  return {
    apiPrefixes: [...served.queryPaths, ...prefixes],
    pages: pagesOf(app.tree.mounted),
    render: (request, template) =>
      // The shell is read for each request without a Layer: nothing is shared or released.
      runtime.runPromise(
        Effect.provideServiceEffect(served.document(request), DocumentShell, Effect.fromResult(marked(template))),
      ),
    revalidate: (paths) =>
      runtime.runPromise(
        Effect.flatMap(Effect.service(KeptDocuments.KeptDocuments), (documents) => documents.revalidate(paths)),
      ),
    handleRequest(request, template) {
      const query = served.query(request)
      if (Option.isSome(query)) return runtime.runPromise(query.value)
      const path = prefixes.length ? new URL(request.url).pathname : undefined
      if (path && prefixes.some((prefix) => matchesPrefix(path, prefix))) {
        return runtime.runPromise(Effect.flatMap(HttpEndpoints, (serve) => serve(request)))
      }
      const reply = served.submit(request, shellOf(template))
      if (reply === undefined) return undefined
      return runtime.runPromise(reply)
    },
    dispose: () => runtime.dispose(),
  }
}
