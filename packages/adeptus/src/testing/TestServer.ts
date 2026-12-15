import { Context, Effect, Layer, Option } from "effect"
import type { Scope } from "effect"
import type { Loads } from "../core/loads/Loads"
import type { Bindable } from "../core/query/QueryEndpoint"
import type { AnyRoute, AsLayout } from "../core/route/Route"
import * as Session from "../core/Session"
import type { Definition } from "../dom/Definition"
import * as Templates from "../renderer/template"
import type { ActionNeeds, Binding } from "../server/Actions"
import { DocumentShell, type InvalidShell } from "../server/document/Shell"
import type { HandlerOptions } from "../server/HandlerOptions"
import type { Authorize } from "../server/http/QueryRoute"
import type { Built } from "../server/ServerRouter"
import { appHandlers } from "../server/ServerRoutes"
import { addressOf, origin, servicesOf } from "./TestRouter"

type Bindings = ReadonlyArray<Binding<unknown>>

/** The smallest document a page is drawn into: its outlet `#view` and the payload after it. */
const SHELL = `<!doctype html><html><head></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>`

/** What a server in a test stands on: nobody signed in, template views, and the shell. */
const ground = (shell: string) => Layer.mergeAll(Session.anonymous, Templates.layer, DocumentShell.layer(shell))

type Platform = Layer.Success<ReturnType<typeof ground>>

/** The services `Testing.server` provides itself: the session, the view renderer and
 * the document shell, and each request's own history, store and scope.
 *
 * @since 0.2.0
 * @category Testing
 */
export type ServerGround = Platform | Built

/** What `Testing.server` takes besides the app: what the generated server entry is
 * given, the action bindings and query endpoints the test exercises, and the HTTP
 * settings of `ServerRouter.handler`.
 *
 * @since 0.2.0
 * @category Testing
 */
export interface ServerOptions<
  Routes extends AnyRoute,
  B extends Bindings,
  QE,
  QR,
  QA,
  ROut,
  E,
  RIn,
  Out,
  RE,
  In,
> extends Omit<HandlerOptions<Routes, unknown, Loads>, "actions" | "appMemoMap" | "includeJournal" | "actionTimings"> {
  /** Built once for the server and released with the test's scope, like `appLayer`:
   * every request reads the same ones, so what an action writes the next document
   * reads. */
  readonly services?: Layer.Layer<ROut, E, RIn>
  /** Built for each request over its own history, store and the `services`, like the
   * `services` of `src/app.server.ts`. */
  readonly requestLayer?: (request: Request) => Layer.Layer<Out, RE, In>
  /** The form bindings to serve (`ServerActions.forPage`, `ServerActions.bind`). A
   * form with none answers 404. */
  readonly actions?: B
  /** The query endpoints to serve at their paths (`Query.endpoint`). */
  readonly queries?: ReadonlyArray<Bindable<QE, QR>>
  /** HTTP status for a declared query error. Defaults to 422. */
  readonly queryStatus?: (error: NoInfer<QE>) => number
  /** Who may read each of `queries`: a typed failure is a 403. */
  readonly authorizeQuery?: Authorize<QA>
  /** The HTML documents are drawn into, with `<!--router-view-->` and
   * `<!--router-tail-->` (the app's `index.html`). A bare document by default. */
  readonly shell?: string
}

/** An app's server, in process: what the generated server entry answers, as Effects.
 *
 * @since 0.2.0
 * @category Testing
 */
export interface TestServer {
  /** Answers a request as the server would: a query endpoint at its path, a form
   * posted to a page, or the document at a GET's address. A path is read at
   * `https://app.test`. Read the body (`response.text()`) or cancel it: a streamed
   * document keeps its request open until then. */
  readonly fetch: (input: string | URL | Request, init?: RequestInit) => Effect.Effect<Response>
  /** Posts a form to the page at `path` as a browser without JavaScript does: its
   * `fields` and `intent`, from the server's own origin. A saved form answers 303, a
   * refused one 422 with its page drawn again. */
  readonly submit: (path: string, intent: string, fields?: Readonly<Record<string, string>>) => Effect.Effect<Response>
}

const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } })

/**
 * The server side of an app, callable in process: its documents, forms and query
 * endpoints, answered as the generated server entry answers them, with no Vite and no
 * port. `services` are built once for the server, in the test's scope; any service the
 * pages, actions or queries read that nothing given here builds is asked of the test.
 *
 * Time is Effect's `Clock`: under `TestClock` a slow loader waits until the test moves
 * the clock, so fork the request first.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { FormAction } from "@adeptus/core"
 * import { ServerActions } from "@adeptus/core/server"
 * import { App, Page } from "@adeptus/core/web"
 * import { Testing } from "@adeptus/core/testing"
 *
 * const rename = FormAction.define({
 *   input: Schema.Struct({ title: Schema.String }),
 *   success: Schema.String,
 *   error: Schema.String,
 * })
 * const editor = Page.define({
 *   path: "/edit",
 *   actions: { rename },
 *   view: (page, { el }) => el("form", { method: "post" }, el("button", page.intent("rename"), "Save")),
 * })
 * const app = App.define({ pages: [editor] })
 *
 * export const saved = Effect.gen(function* () {
 *   const server = yield* Testing.server(app, {
 *     actions: ServerActions.forPage(editor, { rename: ({ input }) => Effect.succeed(input.title) }),
 *   })
 *   const response = yield* server.submit("/edit", "rename", { title: "Atlas" })
 *   return response.status // 303
 * }).pipe(Effect.scoped)
 * ```
 *
 * @since 0.2.0
 * @category Testing
 */
export const server = <
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  const B extends Bindings = readonly [],
  QE = never,
  QR = never,
  QA = never,
  ROut = never,
  E = never,
  RIn = never,
  Out = never,
  RE = never,
  In = never,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: ServerOptions<Routes | AsLayout<Layouts>, B, QE, QR, QA, ROut, E, RIn, Out, RE, In> = {},
): Effect.Effect<
  TestServer,
  InvalidShell | E,
  | Scope.Scope
  | Exclude<Reads | PR | ActionNeeds<Routes, B[number]> | QR | QA | In, ServerGround | ROut | Out>
  | Exclude<RIn, Platform>
> =>
  Effect.gen(function* () {
    // What the test itself gives: what nothing built here builds.
    type Remaining =
      | Exclude<Reads | PR | ActionNeeds<Routes, B[number]> | QR | QA | In, ServerGround | ROut | Out>
      | Exclude<RIn, Platform>
    // The handler's own options: `services` is built here, by `servicesOf`.
    const { services: _, requestLayer, shell = SHELL, ...handlerOptions } = options
    const memoMap = yield* Layer.makeMemoMap
    // The app's services, built over the ground and kept with it for every request. A
    // request's `requestLayer` reuses what they built instead of building it again.
    const base = ground(shell)
    const given = servicesOf(options).pipe(Layer.provideMerge(base))
    const built = yield* Layer.buildWithMemoMap(given, memoMap, yield* Effect.scope)
    const handlers = appHandlers(app, {
      ...handlerOptions,
      requestLayer: requestLayer ?? (() => Layer.empty),
      appMemoMap: memoMap,
    })
    // What the test gives, under what was built here.
    const context = Context.merge(yield* Effect.context<Remaining>(), built)
    // The order of the server entry: a query endpoint by its path, a form, a document.
    const reply = Effect.fnUntraced(function* (request: Request) {
      const query = handlers.query(request)
      if (Option.isSome(query)) return yield* query.value
      const submitted = handlers.submit(request, Effect.asSome(Effect.service(DocumentShell)))
      if (submitted !== undefined) return yield* submitted
      if (request.method !== "GET" && request.method !== "HEAD") return notFound()
      return yield* handlers.document(request)
    })
    // The context holds every service a request asks for: the ground and the services
    // built above, and `Remaining`, which is the rest of what the pages, actions,
    // queries and `requestLayer` read. TypeScript cannot subtract those generic unions.
    const answer = (request: Request) => Effect.provide(reply(request), context) as Effect.Effect<Response>
    return {
      fetch: (input, init) => answer(new Request(input instanceof Request ? input : addressOf(input), init)),
      submit: (path, intent, fields = {}) => {
        const body = new FormData()
        for (const [name, value] of Object.entries(fields)) body.set(name, value)
        body.set("intent", intent)
        return answer(new Request(addressOf(path), { method: "POST", body, headers: { origin } }))
      },
    } satisfies TestServer
  })
