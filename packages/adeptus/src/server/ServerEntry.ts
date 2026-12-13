import { Effect, Layer } from "effect"
import type { Loads } from "../core/loads/Loads"
import { InvalidDeclaration } from "../core/errors"
import { bindQuery, type Bindable } from "../core/query/QueryEndpoint"
import type { AnyRoute, AsLayout } from "../core/route/Route"
import * as Session from "../core/Session"
import type { Definition } from "../dom/Definition"
import type { ViewRenderer } from "../dom/DomView"
import * as Templates from "../renderer/template"
import type { ActionNeeds, Binding } from "./Actions"
import { DocumentShell } from "./document/Shell"
import type { HandlerOptions } from "./HandlerOptions"
import { queryHandler } from "./http/QueryRoute"
import { type Built, requestHandlers } from "./ServerRouter"

type Platform = Session.SessionIdentity | ViewRenderer
type Queries = ReadonlyArray<Bindable<unknown, unknown>>
type Actions = ReadonlyArray<Binding<unknown>>
type QueryNeeds<T> = T extends Bindable<infer _E, infer R> ? R : never
type QueryError<T> = T extends Bindable<infer E, infer _R> ? E : never

type RequestLayer<R> = (request: Request) => Layer.Layer<R, unknown, Built | Platform>
type RequestServices<R> = [Exclude<R, Built | Platform>] extends [never]
  ? { readonly requestLayer?: RequestLayer<never> }
  : { readonly requestLayer: RequestLayer<Exclude<R, Built | Platform>> }

type Needs<Routes, Reads, PR, QR, B extends Actions> = Reads | PR | ActionNeeds<Routes, B[number]> | QR

type Options<Routes extends AnyRoute, QE, QR, B extends Actions> =
  Omit<HandlerOptions<Routes, unknown, Loads>, "actions"> & {
    /** Explicitly expose these query contracts at their exact paths. */
    readonly queries?: ReadonlyArray<Bindable<QE, QR>>
    /** HTTP status for a declared query error. Defaults to 422. */
    readonly queryStatus?: (error: NoInfer<QE>) => number
    /** Bind form actions to their implementation on the server. */
    readonly actions?: B
  }

/** Type a standalone configuration with ServerEntryOptions<typeof app, typeof queries, typeof actions>. */
export type ServerEntryOptions<App, Q extends Queries = readonly [], B extends Actions = readonly []> =
  App extends Definition<infer Routes, infer _Services, infer Reads, infer PR, infer Layouts, infer _Self>
    ? Options<Routes | AsLayout<Layouts>, QueryError<Q[number]>, QueryNeeds<Q[number]>, B>
      & RequestServices<Needs<Routes, Reads, PR, QueryNeeds<Q[number]>, B>>
    : never

export interface ServerEntry {
  readonly apiPrefixes: ReadonlyArray<string>
  readonly render: (request: Request, template: string) => Promise<Response>
  readonly handleRequest: (request: Request, template?: () => Promise<string>) => Promise<Response> | undefined
  readonly dispose?: () => void | Promise<void>
}

const defaults = Layer.merge(Session.anonymous, Templates.layer)

// The request's built-in services are already available to this layer.
function services<R>(options: RequestServices<R> | undefined): RequestLayer<R>
function services(options?: RequestServices<never>) {
  return options?.requestLayer ?? (() => Layer.empty)
}

type Config<Routes extends AnyRoute, Layouts extends AnyRoute, Reads, PR, QE, QR, B extends Actions> =
  Options<Routes | AsLayout<Layouts>, QE, QR, B> & RequestServices<Needs<Routes, Reads, PR, QR, B>>

/** A Fetch-compatible entry for template pages. Query and form requests run
 * before the host reads the HTML shell, with their own request services. */
export function createServerEntry<
  Routes extends AnyRoute, Services, Reads extends Built | Platform, PR extends Built | Platform, Layouts extends AnyRoute, Self,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
): ServerEntry
export function createServerEntry<
  Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self,
  const Q extends Queries = readonly [], const B extends Actions = readonly [],
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: Omit<Config<Routes, Layouts, Reads, PR, QueryError<Q[number]>, QueryNeeds<Q[number]>, B>, "queries"> & { readonly queries?: Q },
): ServerEntry
export function createServerEntry<
  Routes extends AnyRoute, Services, Reads, PR, Layouts extends AnyRoute, Self, QE, QR, const B extends Actions,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options?: Config<Routes, Layouts, Reads, PR, QE, QR, B>,
): ServerEntry {
  type Required = Needs<Routes, Reads, PR, QR, B>
  const requestLayer = services<Required>(options)
  const routes = requestHandlers(app, { ...options, requestLayer })
  const queries = new Map<string, (request: Request) => Effect.Effect<Response, unknown, QR | Built>>()
  for (const endpoint of options?.queries ?? []) {
    const { path } = endpoint
    if (queries.has(path)) throw new InvalidDeclaration({ api: "Query.endpoint", reason: "duplicate-binding", subject: path })
    queries.set(path, endpoint[bindQuery](source => queryHandler(source, options?.queryStatus)))
  }
  return {
    apiPrefixes: [...queries.keys()],
    render: (request, template) => Effect.runPromise(routes.document(request).pipe(
      Effect.provide(defaults),
      Effect.provide(DocumentShell.layer(template)),
    )),
    handleRequest(request) {
      const query = queries.get(new URL(request.url).pathname)
      const reply = query ? routes.direct(request, query(request)) : routes.action(request)
      if (reply === undefined) return undefined
      return Effect.runPromise(reply.pipe(Effect.provide(defaults)))
    },
  }
}
