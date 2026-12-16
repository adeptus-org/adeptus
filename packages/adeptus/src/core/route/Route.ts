import { define } from "./Define"
import { redirect, redirectWith } from "./Redirect"
import { tree } from "./Tree"
import { query } from "../query/RouteQuery"

// A route, as the app declares it, mounts it in a tree and links to it. Each part is a
// module of its own under `route/`; this one gathers what they make public.

export {
  ActionFields,
  ActionStatus,
  FieldValue,
  FormFields,
  actionFields,
  contractOf,
  formContractOf,
  formFields,
  prepareFormAction,
} from "./Actions"
export type {
  ActionBuilder,
  ActionErrorOf,
  ActionFailureOf,
  ActionInput,
  ActionResultOf,
  ActionSpec,
  Actions,
  ActionsOf,
  BuiltAction,
  FormContract,
  IntentOf,
} from "./Actions"
export { CurrentTree, Redirect, RedirectStatus } from "./Redirect"
export { openRequestBranch } from "./Branch"
export { addressChain, isDecoded, match, matchChain, prepareAddress } from "./Address"
export type { Chain, DecodedAddress, DecodedMatch, InvalidMatch, Match } from "./Address"
export { rank, selectRoute } from "./Selection"
export { hrefIn, linkIn } from "./Links"
export { flatten, sharedIntents, sharedRouteIds } from "./Nodes"
export { nodeOf, rootsOf } from "./Mount"
export type {
  AsLayout,
  Given,
  GivenAt,
  InvalidAddress,
  LayoutEntry,
  LayoutMatch,
  LayoutsIn,
  Matched,
  ReadServicesIn,
  ReadServicesOfTree,
  RouteEntry,
  RouteTree,
  RoutesOf,
  RoutesOfTree,
  ServicesIn,
  ServicesOfTree,
  TreeEntry,
  TreeMatch,
  UnknownAddress,
  ValidEntries,
} from "./TreeTypes"
export { CommitWhen, ErrorPlacement, LinkStatus, Values } from "./Schemas"
export type { ParamsSchema, SearchSchema } from "./Schemas"
export type { LoadContext, Persist, QueryContext, Resource, ResourceStates, Resources } from "./Spec"
export { routeResources } from "./Shapes"
export { runLoader } from "./Loader"
export type {
  AnyRoute,
  CacheKeyError,
  DataOf,
  DefinedRoute,
  ErrorOf,
  GivesOf,
  IdOf,
  LevelServicesOf,
  MountedRoute,
  ParamsOf,
  ReadServicesOf,
  ResourcesOf,
  SearchOf,
  ServicesOf,
} from "./Shapes"
export type { HrefArgs, HrefBuilder, HrefError, HrefInput } from "./Href"
export { ResourceState } from "../ResourceState"
export { FreshnessMode } from "../cache/Freshness"

/**
 * Routes, as an app declares them: `define` a route, mount routes at their paths with
 * `tree`, read a route's data from a query with `query`, and lead a guard elsewhere
 * with `redirect` or `redirectWith`.
 *
 * @since 0.1.0
 * @category Routing
 */
export const Route = {
  /**
   * Declare a route's data and behavior before mounting it in a tree. Queries
   * render on the server by default. Set `ssr: false` to defer the matched
   * branch to the browser.
   *
   * Use `load: read` for a client Effect. Since 0.3.0, `run`, `key`, `tags`,
   * `staleTime` and `freshness` belong together inside `load`. Server rendering
   * requires `ssr: true`, `load.success` and a `load.error` codec for any
   * typed failures other than redirects.
   *
   * @since 0.1.0
   * @category Routing
   * @example
   * ```ts
   * import { Route } from "@adeptus/core"
   * import { Effect, Schema } from "effect"
   *
   * export const home = Route.define({
   *   id: "home",
   *   ssr: true,
   *   load: { run: () => Effect.succeed("Trails"), success: Schema.String },
   * })
   * ```
   */
  define,
  tree,
  query,
  /**
   * Leads elsewhere instead of opening the route: a guard, or a load once it has read
   * what decides it, fails with it. The address is a string, or a route of the app
   * with its params and `{ search }`, where the router's tree mounts it. A server
   * answers 302; `redirectWith` says another status.
   *
   * @since 0.1.0
   * @category Routing
   */
  redirect,
  redirectWith,
}
