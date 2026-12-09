import { define } from "./route/Define"
import { guard, redirect } from "./route/Guards"
import { tree } from "./route/Tree"
import { query } from "./RouteQuery"

// A route, as the app declares it, mounts it in a tree and links to it. Each part is a
// module of its own under `route/`; this one gathers what they make public.

export { ActionFields, ActionStatus, FormFields, contractOf, formContractOf, formFields, prepareFormAction } from "./route/Actions"
export type { ActionBuilder, ActionErrorOf, ActionFailureOf, ActionInput, ActionResultOf, ActionSpec, Actions, ActionsOf, BuiltAction, FormContract, IntentOf } from "./route/Actions"
export { CurrentTree, Redirect, guard, runGuards } from "./route/Guards"
export type { AnyGuard, Guard, GuardContext, GuardOutcome, GuardedRoute, Guards } from "./route/Guards"
export { addressChain, isDecoded, match, matchChain } from "./route/Address"
export type { Chain, DecodedMatch, InvalidMatch, Match } from "./route/Address"
export { rank, selectRoute } from "./route/Selection"
export { hrefIn, linkIn } from "./route/Links"
export { flatten, sharedIntents, sharedRouteIds } from "./route/Nodes"
export { nodeOf, rootsOf } from "./route/Mount"
export type {
  AsLayout, InvalidAddress, LayoutEntry, LayoutMatch, LayoutsIn, Matched, ReadServicesIn, ReadServicesOfTree,
  RouteEntry, RouteTree, RoutesOf, RoutesOfTree, ServicesIn, ServicesOfTree, TreeEntry, TreeMatch, UnknownAddress, ValidEntries,
} from "./route/TreeTypes"
export { CommitWhen, ErrorPlacement, LinkStatus, Values } from "./route/Schemas"
export type { ParamsSchema, SearchSchema } from "./route/Schemas"
export type { LoadContext, Persist, Resource, ResourceStates, Resources } from "./route/Spec"
export { routeResources, runLoader } from "./route/Shapes"
export type {
  AnyRoute, CacheKeyError, DataOf, DefinedRoute, ErrorOf, GivesOf, GuardServicesOf, MountedRoute, ParamsOf, ReadServicesOf,
  ResourcesOf, SearchOf, ServicesOf,
} from "./route/Shapes"
export type { HrefArgs, HrefBuilder, HrefError, HrefInput } from "./route/Href"
export { ResourceState } from "./ResourceState"
export { FreshnessMode } from "./Freshness"

export const Route = { define, tree, query, guard, redirect }
