import type { AnyRoute } from "../core/route/Route"
import type * as Base from "../screen/page/Page"
import type { ViewTools } from "./DomView"

/** A page drawn in a document: `screen/page/Page`'s, its views typed by the DOM host.
 * What the web exports as `Page`. */
export { ForeignViews, InvalidPages, lazy, State, Transitions } from "../screen/page/Page"
export type { Lazy } from "../screen/page/Page"
export { component, screen, ServiceNotProvided, template, uiIn as ui } from "../renderer/template/Template"
export { paramsOf } from "../renderer/view/View"
export type { TemplateNode, TemplateElement, TemplatePage, TemplateScreen, TemplateUI, TemplateView, Attributes as TemplateAttributes } from "../renderer/template/Template"

// A page, a view or a table of pages typed by hand says its components use no service:
// one whose components do is typed by what `Page.template` returns, which says which.
export type Spec<R extends AnyRoute> = Base.Spec<R, ViewTools, never>
export type Props<R extends AnyRoute, S extends Base.State> = Base.Props<R, S, ViewTools>
export type View<R extends AnyRoute, S extends Base.State = "ready"> = Base.View<R, S, ViewTools>
export type Input<R extends AnyRoute, S extends Base.State = "ready"> = Base.Input<R, S, ViewTools, never>
export type PagesOf<Routes extends AnyRoute> = Base.PagesOf<Routes, ViewTools, never>
