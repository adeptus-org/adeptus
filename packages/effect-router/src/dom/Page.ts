import type { AnyRoute } from "../core/route/Route"
import type * as Base from "../screen/page/Page"
import type { ViewTools } from "./DomView"

/** A page drawn in a document: `screen/page/Page`'s, its views typed by the DOM host.
 * What the web exports as `Page`. */
export { ForeignViews, InvalidPages, lazy, screen, State, template, Transitions } from "../screen/page/Page"
export type { Lazy, TemplateAttributes, TemplateElement, TemplateNode, TemplatePage, TemplateScreen, TemplateUI } from "../screen/page/Page"

export type Spec<R extends AnyRoute> = Base.Spec<R, ViewTools>
export type Props<R extends AnyRoute, S extends Base.State> = Base.Props<R, S, ViewTools>
export type View<R extends AnyRoute, S extends Base.State = "ready"> = Base.View<R, S, ViewTools>
export type Input<R extends AnyRoute, S extends Base.State = "ready"> = Base.Input<R, S, ViewTools>
export type PagesOf<Routes extends AnyRoute> = Base.PagesOf<Routes, ViewTools>
