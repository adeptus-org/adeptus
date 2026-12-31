/** Rendering route views on the web and on the server. The names a web renderer uses
 * (`ViewTools`, `ViewRenderer`, `ViewRendererShape`) are the DOM host's; a renderer
 * for another host starts from `Host`, `HostViewTools` and `HostRendererShape`. */
export {
  rendererViews,
  ServerViewInput,
  ServerViewTarget,
  ViewNotRendered,
  ViewRenderFailed,
} from "./view/ViewRenderer"
export type { RegionWriter, RenderedView, ServerView, ServerViewField, ViewRenderError } from "./view/ViewRenderer"
export type { ViewRendererShape as HostRendererShape } from "./view/ViewRenderer"
export { ViewRenderer } from "./view/DomHost"
export { NavigationFailure, NavigationStatus, Navigator, RefreshStatus, RouterStatus } from "./view/NavigationServices"
export type { BuiltinViewServices, NavigatorShape, RouterStatusShape } from "./view/NavigationServices"
export type { DomHost, ViewRendererShape, ViewTools } from "./view/DomHost"
export { RegionId, regionAttributes, RenderId, rootAttributes, ViewScope, viewScope } from "./Markers"
export { escapeAttribute, escapeText, inScript } from "./Html"
export { dom, described } from "./view/ViewFunctions"
export { RendererFamily } from "./view/View"
export type { DescribedView, DomView, Draw, ElementOf, Host, NodeOf, ServerProps, View } from "./view/View"
export type { ViewTools as HostViewTools } from "./view/View"
