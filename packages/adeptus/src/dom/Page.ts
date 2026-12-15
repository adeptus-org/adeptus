/**
 * Pages drawn in a document: `Page.define` declares one with its address, data,
 * actions and view, and the rest of the namespace writes its views (`template`,
 * `component`, `ref`, `screen`), its `head` and its `transitions`. `screen/page/Page`'s,
 * its views typed by the DOM host.
 *
 * @since 0.1.0
 * @category Pages
 */

import type { AnyRoute } from "../core/route/Route"
import type * as Base from "../screen/page/Page"
import type { ViewTools } from "./DomView"

export {
  DocumentHead,
  ForeignViews,
  head,
  HeadAttr,
  HeadTag,
  InvalidPages,
  lazy,
  State,
  Transitions,
} from "../screen/page/Page"
export type { DocumentHeadInput, HeadPage, HeadSpec, HeadTagInput, Lazy } from "../screen/page/Page"
export { component, ref, screen, ServiceNotProvided, template, uiIn as ui } from "../renderer/template/Template"
export { elementResource, type ElementResource } from "./ElementResource"
export { paramsOf } from "../renderer/view/View"
export { define } from "./DefinePage"
export type {
  RefBinding,
  TemplateNode,
  TemplateRoot,
  LocalState,
  TemplateElement,
  TemplatePage,
  TemplateScreen,
  TemplateUI,
  TemplateView,
  Attributes as TemplateAttributes,
} from "../renderer/template/Template"

// A page, a view or a table of pages typed by hand says its components and refs use no service:
// one whose components or refs do is typed by what `Page.template` returns, which says which.
/** The page of one route, as `WebRouter.define` takes it under the route's id: its
 * `views` by state, its `head` and its `transitions`.
 *
 * @since 0.1.0
 * @category Pages
 */
export type Spec<R extends AnyRoute> = Base.Spec<R, ViewTools, never, never>
/** What a page's view of a state is given: `ReadyProps` for `ready`, `ErrorViewProps`
 * for `error`, `FrameProps` for `loading` and `frame`.
 *
 * @since 0.1.0
 * @category Pages
 */
export type Props<R extends AnyRoute, S extends Base.State> = Base.Props<R, S, ViewTools>
/** A page's view of a state, written apart: `const projectView: Page.View<typeof project> = (props) => …`.
 *
 * @since 0.1.0
 * @category Pages
 */
export type View<R extends AnyRoute, S extends Base.State = "ready"> = Base.View<R, S, ViewTools>
/** A page's view of a state, given at once or lazily (`Page.lazy`).
 *
 * @since 0.1.0
 * @category Pages
 */
export type Input<R extends AnyRoute, S extends Base.State = "ready"> = Base.Input<R, S, ViewTools, never, never>
/** A page for each route of the tree, under the route's id, as an app types the table
 * by hand: their components and refs use no service.
 *
 * @since 0.1.0
 * @category Pages
 */
export type PagesOf<Routes extends AnyRoute> = Base.PagesOf<Routes, ViewTools, never, never>
