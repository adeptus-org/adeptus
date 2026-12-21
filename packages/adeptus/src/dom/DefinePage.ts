import { Predicate, Schema, type Layer } from "effect"
import type { Actions, AnyRoute, DefinedRoute, ParamsOf, ParamsSchema, Redirect, Resources } from "../core/route/Route"
import { descriptor } from "../core/route/Define"
import type { RouteError } from "../core/route/BranchSpec"
import type { Decoded, DecodedSearch } from "../core/route/Schemas"
import type {
  ActionsOption,
  ClientLoad,
  ClientOnly,
  DataSource,
  Declared,
  ErasedSpec,
  LevelOptions,
  LoadFailure,
  RouteBehavior,
  ServerOf,
  SsrPolicy,
} from "../core/route/Spec"
import { pageForms, type ClientActions, type Definitions, type WithForms } from "../core/route/FormAction"
import type { ParamsAt } from "../core/route/TreeTypes"
import { screen, template } from "../renderer/template/Template"
import type {
  ClientNeedsOf,
  NeedsOf,
  TemplatePage,
  TemplateRoot,
  TemplateScreen,
  TemplateUI,
  TemplateView,
} from "../renderer/template/Template"
import type { Follows, Now, Resolved, Uses, UsesOf } from "../renderer/view/ViewServices"
import type { ErrorViewProps, FrameProps, ReadyProps, ViewTools } from "./DomView"
import {
  head,
  lazy,
  type DocumentHeadInput,
  type HeadPage,
  type HeadSpec,
  type Lazy,
  type Transitions,
} from "../screen/page/Page"

type ParamFields = ParamsSchema["fields"]
/** A search field's text in the URL: one value, or every value of its name for a list. */
type SearchFields = Readonly<
  Record<string, Schema.Top & Schema.ConstraintCodec<unknown, string | ReadonlyArray<string> | undefined>>
>
type FieldsOf<F> = F extends Schema.Struct.Fields ? Schema.Struct<F> : undefined
type ParamsIn<Params extends ParamFields | undefined> = Decoded<FieldsOf<Params>>
type SearchIn<Search extends SearchFields | undefined> = DecodedSearch<FieldsOf<Search>>
/** A page's own `actions`: shared FormAction contracts by intent, or the builder of
 * custom client actions. Declared contracts make the record form required. */
type PageActions<
  Params extends ParamFields | undefined,
  Search extends SearchFields | undefined,
  Data,
  Acts extends Actions,
  F extends Definitions,
> = {
  /** Declare shared FormAction contracts by intent, or build custom client actions. */
  readonly actions?: ActionsOption<ParamsIn<Params>, SearchIn<Search>, Data, Acts> | (Readonly<F> & Definitions)
} & ([keyof F] extends [never] ? {} : { readonly actions: Readonly<F> })
/** What a page with data says besides its address: the route's options without
 * `id`, `params` and `search`, which the page's path and fields give. Built from the
 * route's plain parts, never by omitting keys of its options: a mapped or conditional
 * type there would keep `load`'s inferred data from reaching `actions`. */
type PageRouteOptions<
  Params extends ParamFields | undefined,
  Search extends SearchFields | undefined,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  GE,
  GR,
  P extends Layer.Any,
  Policy extends SsrPolicy,
  F extends Definitions,
  PublicError,
> = DataSource<ParamsIn<Params>, SearchIn<Search>, Data, E, R, Policy, PublicError> &
  Policy &
  Declared<{ provides: P }> &
  LevelOptions<ParamsIn<Params>, SearchIn<Search>, Data, LoadFailure<E, PublicError>, Res, GE, GR, P> &
  PageActions<Params, Search, Data, Acts, F>
/** A page without data: no load, no query, nothing that describes either. */
type PageNoLoadOptions<
  Params extends ParamFields | undefined,
  Search extends SearchFields | undefined,
  Res extends Resources,
  Acts extends Actions,
  GE,
  GR,
  P extends Layer.Any,
  F extends Definitions,
> = { readonly load?: never; readonly query?: never } & Declared<{ provides: P }> &
  LevelOptions<ParamsIn<Params>, SearchIn<Search>, null, never, Res, GE, GR, P> &
  PageActions<Params, Search, null, Acts, F>

type ScreenRoot = TemplateRoot<unknown, unknown>
type Screen<P extends ViewTools, Root extends ScreenRoot> = (props: TemplateScreen<P>, ui: TemplateUI) => Root
// A screen or head may come before resources and actions. Contextually typing
// either with the full route would fix those later callbacks' return types to {}.
type ScreenRoute<
  Params extends ParamFields | undefined,
  Search extends SearchFields | undefined,
  Data = never,
  E = never,
> = DefinedRoute<FieldsOf<Params>, undefined, Data, E, never, {}, {}, FieldsOf<Search>>
/** A head that reads services of its level, as `Page.head` does with a route: computed again
 * in the browser whenever a ref it follows changes. */
type FollowingHead<Page, U extends Uses, F extends Follows<F>> = {
  readonly uses: U
  readonly follows?: (services: Resolved<U>) => F
  readonly compute: (page: Page, services: Resolved<U>, now: Now<F>) => DocumentHeadInput
}
type PageScreens<
  Params extends ParamFields | undefined,
  Search extends SearchFields | undefined,
  Data,
  E,
  Loading extends ScreenRoot,
  Failure extends ScreenRoot,
  HU extends Uses,
  HF extends Follows<HF>,
> = {
  /** The document's title, tags and `<html>` attributes: a function of the page, or
   * `{ uses, follows, compute }` to draw them from services too. */
  readonly head?:
    | ((page: HeadPage<ScreenRoute<Params, Search, Data, NoInfer<E>>>) => DocumentHeadInput)
    | FollowingHead<HeadPage<ScreenRoute<Params, Search, Data, NoInfer<E>>>, HU, HF>
  /** Override the app's loading and error screens for this route. These screens use app services. */
  readonly screens?: {
    readonly loading?: Screen<FrameProps<ScreenRoute<Params, Search>>, Loading>
    readonly error?: Screen<ErrorViewProps<NoInfer<E>>, Failure>
  }
}
/** How a page is drawn once its data is here. */
export type PageDraw<R extends AnyRoute, Needs = never, ClientNeeds = never> = (
  page: TemplatePage<R>,
  ui: TemplateUI,
) => TemplateRoot<Needs, ClientNeeds>
/** A view in a module of its own, loaded beside the page's data. Its module cannot
 * name the page's type, which refers back to it: it types the page by what it reads
 * of it (`(page: { readonly data: Note }, ui: Page.TemplateUI) => …`). Nor is the
 * page's data inferred from it: the page's `load` or `query` says what it is. */
export type LazyDraw<Needs = never, ClientNeeds = never> = (
  page: never,
  ui: TemplateUI,
) => TemplateRoot<Needs, ClientNeeds>
type PageOptions<Path extends string, Params, Search, R extends AnyRoute, Needs, ClientNeeds> = {
  readonly path: Path
  readonly params?: Params
  readonly search?: Search
  /** Draws the page once its data is here: written in place, or in a module of its
   * own that loads beside the data (`Page.lazy(() => import("./note.view").then((m) => m.noteView))`),
   * which keeps it out of the app's first chunk. */
  readonly view: PageDraw<R, Needs, ClientNeeds> | Lazy<LazyDraw<Needs, ClientNeeds>>
  readonly transitions?: Transitions
} & Declared<{ params: Params; search: Search }> &
  ParamsAt<Path, R>

/** The tree and the template must use the very same route descriptor. */
export const pageSpec = Symbol("adeptus/Page")
export interface DeclaredPage<
  Needs = unknown,
  ClientNeeds = unknown,
  Screens extends ScreenRoot = ScreenRoot,
> extends AnyRoute {
  readonly id: string
  readonly [pageSpec]: () => {
    readonly views: {
      readonly ready:
        | TemplateView<ReadyProps<AnyRoute>, Needs, ClientNeeds>
        | Lazy<TemplateView<ReadyProps<AnyRoute>, Needs, ClientNeeds>>
      readonly loading?: TemplateView<FrameProps<AnyRoute>, NeedsOf<Screens>, ClientNeedsOf<Screens>>
      readonly error?: TemplateView<ErrorViewProps<unknown>, NeedsOf<Screens>, ClientNeedsOf<Screens>>
    }
    readonly head?: HeadSpec<AnyRoute>
    readonly transitions?: Transitions
  }
}

/** The layout and its index may share an address. Each gets its own descriptor and view. */
export interface Layout<
  Path extends string = string,
  L extends DeclaredPage = DeclaredPage,
  Children extends PageList = PageList,
> {
  readonly path: Path
  readonly layout: L
  readonly pages: Children
}
export type Branch = DeclaredPage | Layout
export type PageList = readonly [Branch, ...Array<Branch>]
type Address<B> = B extends Layout ? B["path"] : B extends DeclaredPage ? B["id"] : never
type Under<Path extends string, B> = Path extends "/"
  ? unknown
  : `${Path}/` extends Address<B>
    ? { readonly "use the exact layout path for its index": Path }
    : [Address<B>] extends [Path | `${Path}/${string}`]
      ? unknown
      : { readonly "page outside layout": Exclude<Address<B>, Path | `${Path}/${string}`> }
type ChildParams<B> = ParamsOf<B extends Layout ? B["layout"] : B>
type SharedParams<Params extends ParamFields | undefined, B> = [ChildParams<B>] extends [Decoded<FieldsOf<Params>>]
  ? unknown
  : { readonly "children must reuse layout params": Params }
type ChildrenOf<
  Group extends boolean,
  Path extends string,
  Params extends ParamFields | undefined,
  Children extends PageList,
> = Group extends true
  ? { readonly pages: Children } & Under<NoInfer<Path>, Children[number]> &
      SharedParams<NoInfer<Params>, Children[number]>
  : { readonly pages?: never }
type Id<Group extends boolean, Path extends string> = Group extends true ? `layout:${Path}` : Path
type Entry<
  Group extends boolean,
  Path extends string,
  Children extends PageList,
  R extends DeclaredPage,
> = Group extends true ? Layout<Path, R, Children> : R

/** Select the policy by overload even when the caller fixes the path/data
 * generics. TypeScript does not infer later defaulted generics in that case. */
export type Declare<Group extends boolean> = PageDeclarations<Group, ClientOnly> &
  PageDeclarations<Group, ClientLoad> &
  PageDeclarations<Group, SsrPolicy>

interface PageDeclarations<Group extends boolean, Policy extends SsrPolicy> {
  // A page with no data first: a mistake in a page that loads is then told by the
  // overload of loads, the last one, which names what is wrong with its source.
  <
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
    const Children extends PageList = PageList,
    const F extends Definitions = {},
    Loading extends ScreenRoot = never,
    Failure extends ScreenRoot = never,
    const HU extends Uses = {},
    HF extends Follows<HF> = {},
  >(
    options: PageNoLoadOptions<Params, Search, Res, Acts, GE, GR, P, F> &
      Policy &
      PageOptions<
        Path,
        Params,
        Search,
        DefinedRoute<
          FieldsOf<Params>,
          Id<Group, Path>,
          null,
          never,
          never,
          Res,
          Acts & ClientActions<F>,
          FieldsOf<Search>,
          GE,
          GR,
          NoInfer<P>
        >,
        Needs,
        ClientNeeds
      > &
      PageScreens<Params, Search, null, RouteError<never, GE, P>, Loading, Failure, HU, HF> &
      ChildrenOf<Group, Path, Params, Children>,
  ): Entry<
    Group,
    Path,
    Children,
    DefinedRoute<
      FieldsOf<Params>,
      Id<Group, Path>,
      null,
      never,
      never,
      Res,
      Acts & ClientActions<F>,
      FieldsOf<Search>,
      GE,
      GR,
      P,
      ServerOf<Policy>
    > &
      DeclaredPage<Needs | UsesOf<HU>, ClientNeeds, NoInfer<Loading | Failure>> &
      WithForms<F>
  >
  <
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
    Needs = never,
    ClientNeeds = never,
    const Children extends PageList = PageList,
    const F extends Definitions = {},
    Loading extends ScreenRoot = never,
    Failure extends ScreenRoot = never,
    PublicError = Exclude<E, Redirect>,
    const HU extends Uses = {},
    HF extends Follows<HF> = {},
  >(
    options: PageRouteOptions<Params, Search, Data, E, R, Res, Acts, GE, GR, P, Policy, F, PublicError> &
      PageOptions<
        Path,
        Params,
        Search,
        DefinedRoute<
          FieldsOf<Params>,
          Id<Group, Path>,
          Data,
          LoadFailure<E, PublicError>,
          R,
          Res,
          // Infer form contracts only from the actions record. With a contextual head,
          // inference from the view can otherwise require a record even for a builder.
          Acts & ClientActions<NoInfer<F>>,
          FieldsOf<Search>,
          GE,
          GR,
          NoInfer<P>
        >,
        Needs,
        ClientNeeds
      > &
      PageScreens<Params, Search, Data, RouteError<LoadFailure<E, PublicError>, GE, P>, Loading, Failure, HU, HF> &
      ChildrenOf<Group, Path, Params, Children>,
  ): Entry<
    Group,
    Path,
    Children,
    DefinedRoute<
      FieldsOf<Params>,
      Id<Group, Path>,
      Data,
      LoadFailure<E, PublicError>,
      R,
      Res,
      Acts & ClientActions<F>,
      FieldsOf<Search>,
      GE,
      GR,
      P,
      ServerOf<Policy>
    > &
      DeclaredPage<Needs | UsesOf<HU>, ClientNeeds, NoInfer<Loading | Failure>> &
      WithForms<F>
  >
}

function pageActions(actions: ErasedSpec["actions"] | Definitions) {
  if (!actions) return { [pageForms]: {} }
  if (Predicate.isFunction(actions)) return { actions, [pageForms]: {} }
  const forms = Object.freeze({ ...actions })
  const build: ErasedSpec["actions"] = ({ action }) =>
    Object.fromEntries(Object.entries(forms).map(([name, form]) => [name, action(form)]))
  return { actions: build, [pageForms]: forms }
}

const headOf = <U extends Uses, F extends Follows<F>>(
  route: AnyRoute,
  given: ((page: HeadPage<AnyRoute>) => DocumentHeadInput) | FollowingHead<HeadPage<AnyRoute>, U, F>,
): HeadSpec<AnyRoute, UsesOf<U>> =>
  Predicate.isFunction(given)
    ? head(route, given)
    : // Without `follows`, F is empty and `head` gives `compute` nothing to read from it.
      head(route, given as Required<typeof given>, given.compute)

function declare<Group extends boolean>(group: Group): Declare<Group>
function declare(group: boolean): unknown {
  return (
    options: RouteBehavior & {
      readonly path: string
      readonly pages?: PageList
      readonly actions?: ErasedSpec["actions"] | Definitions
      readonly params?: ParamFields
      readonly search?: SearchFields
      readonly view: PageDraw<AnyRoute, unknown, unknown> | Lazy<LazyDraw<unknown, unknown>>
      readonly head?: ((page: never) => DocumentHeadInput) | FollowingHead<never, Uses, Follows<{}>>
      readonly transitions?: Transitions
    },
  ) => {
    // Each callback is installed exclusively on the descriptor whose types it declared.
    const {
      path,
      params,
      search,
      view,
      screens,
      head: metadata,
      transitions,
      pages,
    } = options as PageOptions<string, ParamFields, SearchFields, AnyRoute, unknown, unknown> &
      PageScreens<ParamFields, SearchFields, unknown, unknown, ScreenRoot, ScreenRoot, Uses, {}> &
      SsrPolicy & { readonly pages?: PageList }
    const { [pageForms]: forms, ...actions } = pageActions(options.actions)
    const declaration = {
      ...actions,
      id: group ? "layout:" + path : path,
      params: params && Schema.Struct(params),
      search: search && Schema.Struct(search),
    }
    const metadataOfPage = {
      [pageForms]: forms,
      [pageSpec]: () => ({
        views: {
          ready: Predicate.isFunction(view)
            ? template(route, view)
            : // What it reads of the page is what its module said: unchecked against the page.
              lazy(() => view.load().then((draw) => template(route, draw as PageDraw<AnyRoute, unknown, unknown>))),
          loading: screens?.loading && screen<FrameProps<AnyRoute>>()(screens.loading),
          error: screens?.error && screen<ErrorViewProps<unknown>>()(screens.error),
        },
        head: metadata && headOf(route, metadata),
        transitions,
      }),
    }
    const route = descriptor(declaration, options, metadataOfPage)
    return group ? { path, layout: route, pages } : route
  }
}

/** One page and its address. Use the page itself in links, actions and `App.define`.
 *
 * The `params` and `search` schemas type the input. Choose either `query` or
 * `load` for the data that flows into `head`, `resources`, `actions` and `view`.
 * A query supplies its own codecs and renders on the server by default.
 *
 * Use `load: read` for a client Effect. Since 0.3.0, configure it with
 * `load: { run: read, success, error, key, tags, staleTime, freshness }`.
 * For `ssr: true`, supply `success` and cover every typed failure except
 * redirects with `error`. Both codecs can send data to the browser.
 * Setting `ssr: false` defers the entire matched branch to the browser.
 *
 * `head` is a function of the page. To draw the document from services too, such as a
 * `data-theme` on `<html>`, give `{ uses, follows, compute }`, as `Page.head` takes them:
 * the browser computes it again whenever a followed `SubscriptionRef` changes.
 *
 * @since 0.1.0
 * @category Pages
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Query, Route } from "@adeptus/core"
 * import { Page } from "@adeptus/core/web"
 *
 * const Project = Query.define("app/Project", {
 *   args: { id: Schema.String },
 *   success: Schema.String,
 *   fetch: ({ id }) => Effect.succeed("Project " + id),
 * })
 * export const project = Page.define({
 *   path: "/projects/:id",
 *   params: { id: Schema.String },
 *   query: ({ params }) => Route.query(Project, params),
 *   head: (page) => page._tag === "Ready" ? { title: page.data } : {},
 *   view: (page, { el }) => el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
 * })
 * ```
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Page } from "@adeptus/core/web"
 *
 * export const trail = Page.define({
 *   path: "/trails/:name",
 *   params: { name: Schema.String },
 *   ssr: true,
 *   load: {
 *     run: ({ params }) => Effect.succeed("Notes for " + params.name),
 *     success: Schema.String,
 *   },
 *   view: (page, { el }) => el("h1", {}, page.data),
 * })
 * ```
 */
export const define = declare(false)

/** Child paths are absolute. A page at the layout's own path is its index. */
export const layout = declare(true)
