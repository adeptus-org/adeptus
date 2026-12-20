import { Context, Effect, Layer, Option } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { InvalidDeclaration } from "../core/errors"
import { queryHeader } from "../core/journal/ActionTiming"
import { bindQuery, type Bindable } from "../core/query/QueryEndpoint"
import type { AnyRoute, AsLayout } from "../core/route/Route"
import type { Definition } from "../dom/Definition"
import type { Binding } from "./Actions"
import { timed } from "./ActionTiming"
import { KeptDocuments } from "./document/KeptDocuments"
import { DocumentShell, type Shell } from "./document/Shell"
import type { HandlerOptions } from "./HandlerOptions"
import { type Authorize, queryHandler } from "./http/QueryRoute"
import type { Built } from "./RequestContext"
import { requestHandlers } from "./ServerRouter"

/** The shell a refused native form's page is drawn in: by default the request's
 * `DocumentShell`, if it has one. A host that reads its shell only when it is needed
 * gives that read instead. None: the refusal is answered with its form page.
 *
 * @since 0.2.0
 * @category Server
 */
export const RefusedFormShell = /*#__PURE__*/ Context.Reference<Effect.Effect<Option.Option<Shell>>>(
  "adeptus/server/RefusedFormShell",
  {
    defaultValue: () => Effect.serviceOption(DocumentShell),
  },
)

type Bindings = ReadonlyArray<Binding<unknown>>

/** What `ServerRouter.routes` takes besides the app: the handler's options, the
 * `requestLayer` built for each request, and the query endpoints it serves with who
 * may read them.
 *
 * @since 0.2.0
 * @category Server
 */
export type RoutesOptions<Routes extends AnyRoute, CE, CR, B extends Bindings, QE, QR, QA, Out, E, In> = Omit<
  HandlerOptions<Routes, CE, CR>,
  "actions" | "appMemoMap"
> & {
  readonly actions?: B
  /** Built for each request, over its own store, history and scope. */
  readonly requestLayer: (request: Request) => Layer.Layer<Out, E, In>
  /** Query contracts served at their exact paths. */
  readonly queries?: ReadonlyArray<Bindable<QE, QR>>
  /** Who may read each of `queries`: a typed failure is a 403. */
  readonly authorizeQuery?: Authorize<QA>
}

const notFound = /*#__PURE__*/ HttpServerResponse.empty({ status: 404, headers: { "cache-control": "no-store" } })

/** A response made by the app's handlers, handed to the router as it is. */
const passed = (response: Response) => HttpServerResponse.raw(response, { status: response.status })

/**
 * What a server answers for an app, over the standard `Request` and `Response`: its
 * query endpoints by path, its native forms, and its documents, kept as
 * `KeptDocuments` says. `createServerEntry` and `routes` both dispatch to these.
 */
export const appHandlers = <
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
  const B extends Bindings,
  QE,
  QR,
  QA,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: RoutesOptions<Routes | AsLayout<Layouts>, CE, CR, B, QE, QR, QA, Out, E, In> & {
    readonly appMemoMap: Layer.MemoMap
  },
) => {
  const handlers = requestHandlers(app, options)
  const reads = new Map<string, (request: Request) => ReturnType<typeof handlers.direct<QR | QA | Built>>>()
  const paths: Array<`/${string}`> = []
  for (const endpoint of options.queries ?? []) {
    if (reads.has(endpoint.path))
      throw new InvalidDeclaration({ api: "Query.endpoint", reason: "duplicate-binding", subject: endpoint.path })
    const read = endpoint[bindQuery]((source) => queryHandler(source, options.authorizeQuery))
    reads.set(endpoint.path, (request) => {
      const response = handlers.direct(request, read(request))
      return options.queryTimings && request.method === "GET" && request.headers.get(queryHeader) === "1"
        ? timed(response, queryHeader)
        : response
    })
    paths.push(endpoint.path)
  }
  return {
    /** The paths of the query endpoints. */
    queryPaths: paths,
    /** The query endpoint at the request's path, if there is one. */
    query: (request: Request) =>
      Option.map(Option.fromUndefinedOr(reads.get(new URL(request.url).pathname)), (read) => read(request)),
    /** A form's submission, if the request is one; `shell` is what a refused one's page is drawn in. */
    submit: handlers.action,
    /** The document at the request's address. */
    document: (request: Request) =>
      Effect.flatMap(Effect.service(KeptDocuments), (kept) => kept.serve(request, handlers.document)),
  }
}

/**
 * The app's documents, native forms and query endpoints as routes of Effect's
 * `HttpRouter`: each query at its path, and every other address to the app, a
 * document for a GET or HEAD and a form's submission otherwise. Effect HTTP
 * middleware applies to them as to any route, and other routes of the router take
 * the addresses they name.
 *
 * Each request needs a `DocumentShell` (`HttpRouter.provideRequest(DocumentShell.layer(html))`
 * for a fixed one) and what the pages, actions and queries read and `requestLayer`
 * does not build. A request's own services are built in a child of the MemoMap the
 * routes are built in: a Layer the application built is reused.
 *
 * @since 0.2.0
 * @category Server
 */
export const routes = <
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  Out = never,
  E = never,
  In = never,
  CE = never,
  CR = never,
  const B extends Bindings = readonly [],
  QE = never,
  QR = never,
  QA = never,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: RoutesOptions<Routes | AsLayout<Layouts>, CE, CR, B, QE, QR, QA, Out, E, In>,
) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      const appMemoMap = Option.getOrElse(yield* Effect.serviceOption(Layer.CurrentMemoMap), () =>
        Layer.makeMemoMapUnsafe(),
      )
      const served = appHandlers(app, { ...options, appMemoMap })
      for (const path of served.queryPaths) {
        yield* router.add(
          "*",
          path,
          Effect.fnUntraced(function* (incoming) {
            const request = yield* HttpServerRequest.toWeb(incoming)
            return yield* Option.match(served.query(request), {
              onNone: () => Effect.succeed(notFound),
              onSome: Effect.map(passed),
            })
          }),
        )
      }
      yield* router.add(
        "*",
        "*",
        Effect.fnUntraced(function* (incoming) {
          const request = yield* HttpServerRequest.toWeb(incoming)
          const submitted = served.submit(request, Effect.flatten(RefusedFormShell))
          if (submitted !== undefined) return passed(yield* submitted)
          if (request.method !== "GET" && request.method !== "HEAD") return notFound
          return passed(yield* served.document(request))
        }),
      )
    }),
  )
