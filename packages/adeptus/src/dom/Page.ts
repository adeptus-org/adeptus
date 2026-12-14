import type { AnyRoute } from "../core/route/Route"
import type * as Base from "../screen/page/Page"
import type { ViewTools } from "./DomView"

/** A page drawn in a document: `screen/page/Page`'s, its views typed by the DOM host.
 * What the web exports as `Page`. */
export { DocumentHead, ForeignViews, head, HeadAttr, HeadTag, InvalidPages, lazy, State, Transitions } from "../screen/page/Page"
export type { DocumentHeadInput, HeadPage, HeadSpec, HeadTagInput, Lazy } from "../screen/page/Page"
export { component, ref, screen, ServiceNotProvided, template, uiIn as ui } from "../renderer/template/Template"
export { elementResource, type ElementResource } from "./ElementResource"
export { paramsOf } from "../renderer/view/View"
export { define } from "./DefinePage"
export type { RefBinding, TemplateNode, TemplateRoot, LocalState, TemplateElement, TemplatePage, TemplateScreen, TemplateUI, TemplateView, Attributes as TemplateAttributes } from "../renderer/template/Template"

// A page, a view or a table of pages typed by hand says its components and refs use no service:
// one whose components or refs do is typed by what `Page.template` returns, which says which.
export type Spec<R extends AnyRoute> = Base.Spec<R, ViewTools, never, never>
export type Props<R extends AnyRoute, S extends Base.State> = Base.Props<R, S, ViewTools>
export type View<R extends AnyRoute, S extends Base.State = "ready"> = Base.View<R, S, ViewTools>
export type Input<R extends AnyRoute, S extends Base.State = "ready"> = Base.Input<R, S, ViewTools, never, never>
export type PagesOf<Routes extends AnyRoute> = Base.PagesOf<Routes, ViewTools, never, never>
