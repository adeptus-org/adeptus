import { Schema, type Layer } from "effect"
import type { Actions, AnyRoute, DefinedRoute, ParamsSchema, Resources } from "../core/route/Route"
import { descriptor, type NoLoad } from "../core/route/Define"
import type { Declared, RouteOptions, SourceKind } from "../core/route/Spec"
import type { ParamsAt } from "../core/route/TreeTypes"
import { template } from "../renderer/template/Template"
import type { TemplatePage, TemplateRoot, TemplateUI, TemplateView } from "../renderer/template/Template"
import type { ReadyProps } from "../renderer/view/View"
import { head, type DocumentHead, type HeadPage, type HeadSpec, type Transitions } from "../screen/page/Page"

type ParamFields = ParamsSchema["fields"]
type SearchFields = Readonly<Record<string, Schema.Top & Schema.ConstraintCodec<unknown, string | undefined>>>
type FieldsOf<F> = F extends Schema.Struct.Fields ? Schema.Struct<F> : undefined
type WithoutAddress<T> = T extends unknown ? Omit<T, "id" | "params" | "search"> : never

type PageOptions<Path extends string, Params, Search, R extends AnyRoute, Needs, ClientNeeds> = {
  readonly path: Path
  readonly params?: Params
  readonly search?: Search
  readonly view: (page: TemplatePage<R>, ui: TemplateUI) => TemplateRoot<Needs, ClientNeeds>
  readonly head?: (page: HeadPage<R>) => DocumentHead
  readonly transitions?: Transitions
} & Declared<{ params: Params; search: Search }> & ParamsAt<Path, R>

/** The tree and the template must use the very same route descriptor. */
export const pageSpec = Symbol("adeptus/Page")
export interface DeclaredPage<Needs = unknown, ClientNeeds = unknown> extends AnyRoute {
  readonly id: string
  readonly [pageSpec]: () => {
    readonly views: { readonly ready: TemplateView<ReadyProps<AnyRoute>, Needs, ClientNeeds> }
    readonly head?: HeadSpec<AnyRoute>
    readonly transitions?: Transitions
  }
}

/** One page and its address. Use the page itself in links, actions and `App.define`. */
export function define<
  const Path extends `/${string}`,
  Data,
  const Params extends ParamFields | undefined = undefined,
  const Search extends SearchFields | undefined = undefined,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  GE = never,
  GR = never,
  P extends Layer.Any = never,
  Kind extends SourceKind = undefined,
  Needs = never,
  ClientNeeds = never,
>(
  options: WithoutAddress<RouteOptions<undefined, FieldsOf<Params>, FieldsOf<Search>, Data, E, R, Res, Acts, GE, GR, P, Kind>>
    & PageOptions<Path, Params, Search, DefinedRoute<FieldsOf<Params>, Path, Data, E, R, Res, Acts, FieldsOf<Search>, GE, GR, P>, Needs, ClientNeeds>,
): DefinedRoute<FieldsOf<Params>, Path, Data, E, R, Res, Acts, FieldsOf<Search>, GE, GR, P, Kind extends true | "RouteQuery" ? true : false> & DeclaredPage<Needs, ClientNeeds>
export function define<
  const Path extends `/${string}`,
  const Params extends ParamFields | undefined = undefined,
  const Search extends SearchFields | undefined = undefined,
  Res extends Resources = {},
  Acts extends Actions = {},
  GE = never,
  GR = never,
  P extends Layer.Any = never,
  Needs = never,
  ClientNeeds = never,
>(
  options: WithoutAddress<NoLoad<RouteOptions<undefined, FieldsOf<Params>, FieldsOf<Search>, null, never, never, Res, Acts, GE, GR, P, undefined>>>
    & PageOptions<Path, Params, Search, DefinedRoute<FieldsOf<Params>, Path, null, never, never, Res, Acts, FieldsOf<Search>, GE, GR, P>, Needs, ClientNeeds>,
): DefinedRoute<FieldsOf<Params>, Path, null, never, never, Res, Acts, FieldsOf<Search>, GE, GR, P> & DeclaredPage<Needs, ClientNeeds>
export function define(options: {
  readonly path: string
  readonly params?: ParamFields
  readonly search?: SearchFields
  readonly view: (page: never, ui: TemplateUI) => TemplateRoot<unknown, unknown>
  readonly head?: (page: never) => DocumentHead
  readonly transitions?: Transitions
}): unknown {
  // Each callback is installed exclusively on the descriptor whose types it declared.
  const { path, params, search, view, head: metadata, transitions, ...optionsOfRoute } =
    options as PageOptions<string, ParamFields, SearchFields, AnyRoute, unknown, unknown>
  const declaration = {
    ...optionsOfRoute,
    id: path,
    params: params && Schema.Struct(params),
    search: search && Schema.Struct(search),
    [pageSpec]: () => ({
      views: { ready: template(route, view) },
      head: metadata && head(route, metadata),
      transitions,
    }),
  }
  const route = descriptor(declaration)
  return route
}
