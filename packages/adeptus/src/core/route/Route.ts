import { define } from "./Define"
import { guard, redirect } from "./Guards"
import { tree } from "./Tree"
import { query } from "../query/RouteQuery"

// A route, as the app declares it, mounts it in a tree and links to it. Each part is a
// module of its own under `route/`; this one gathers what they make public.

export { ActionFields, ActionStatus, FormFields, contractOf, formContractOf, formFields, prepareFormAction } from "./Actions"
export type { ActionBuilder, ActionErrorOf, ActionFailureOf, ActionInput, ActionResultOf, ActionSpec, Actions, ActionsOf, BuiltAction, FormContract, IntentOf } from "./Actions"
export { CurrentTree, Redirect, guard, runGuards } from "./Guards"
export type { AnyGuard, Guard, GuardContext, GuardOutcome, GuardedRoute, Guards } from "./Guards"
export { addressChain, isDecoded, match, matchChain } from "./Address"
export type { Chain, DecodedAddress, DecodedMatch, InvalidMatch, Match } from "./Address"
export { rank, selectRoute } from "./Selection"
export { hrefIn, linkIn } from "./Links"
export { flatten, sharedIntents, sharedRouteIds } from "./Nodes"
export { nodeOf, rootsOf } from "./Mount"
export type {
  AsLayout, Given, GivenAt, InvalidAddress, LayoutEntry, LayoutMatch, LayoutsIn, Matched, ReadServicesIn, ReadServicesOfTree,
  RouteEntry, RouteTree, RoutesOf, RoutesOfTree, ServicesIn, ServicesOfTree, TreeEntry, TreeMatch, UnknownAddress, ValidEntries,
} from "./TreeTypes"
export { CommitWhen, ErrorPlacement, LinkStatus, Values } from "./Schemas"
export type { ParamsSchema, SearchSchema } from "./Schemas"
export type { LoadContext, Persist, QueryContext, Resource, ResourceStates, Resources } from "./Spec"
export { routeResources } from "./Shapes"
export { runLoader } from "./Loader"
export type {
  AnyRoute, CacheKeyError, DataOf, DefinedRoute, ErrorOf, GivesOf, GuardServicesOf, MountedRoute, ParamsOf, ReadServicesOf,
  ResourcesOf, SearchOf, ServicesOf,
} from "./Shapes"
export type { HrefArgs, HrefBuilder, HrefError, HrefInput } from "./Href"
export { ResourceState } from "../ResourceState"
export { FreshnessMode } from "../cache/Freshness"

export const Route = { define, tree, query, guard, redirect }
