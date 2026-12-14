import { Effect } from "effect"
import type { AnyRoute } from "../core/route/Route"
import { ref } from "../renderer/template/Template"
import type * as Base from "../screen/page/Page"
import type { ViewTools } from "./DomView"

/** A page drawn in a document: `screen/page/Page`'s, its views typed by the DOM host.
 * What the web exports as `Page`. */
export { DocumentHead, ForeignViews, head, HeadAttr, HeadTag, InvalidPages, lazy, State, Transitions } from "../screen/page/Page"
export type { HeadPage, HeadSpec, Lazy } from "../screen/page/Page"
export { component, ref, screen, ServiceNotProvided, template, uiIn as ui } from "../renderer/template/Template"
export { elementResource, type ElementResource } from "./ElementResource"
export { paramsOf } from "../renderer/view/View"
export { define } from "./DefinePage"

/** Attach to the submit button. Only reset its own form after a successful
 * submission, and leave any edits made while waiting for the reply intact. */
export const resetOnSuccess = ref<HTMLButtonElement | HTMLInputElement>()((button, tools, signal) =>
  Effect.sync(() => {
    let pending: HTMLFormElement | null = null
    const edited = () => { pending = null }
    const form = button.form
    form?.addEventListener("input", edited, { signal })
    form?.addEventListener("change", edited, { signal })
    tools.submitState(button, state => {
      const submitted = pending
      pending = state._tag === "Pending" ? button.form : null
      if (state._tag === "Succeeded" && submitted && submitted === button.form) {
        // A field named "reset" can shadow the method on the form.
        submitted.ownerDocument.defaultView?.HTMLFormElement.prototype.reset.call(submitted)
      }
    })
  }))
export type { RefBinding, TemplateNode, TemplateRoot, LocalState, TemplateElement, TemplatePage, TemplateScreen, TemplateUI, TemplateView, Attributes as TemplateAttributes } from "../renderer/template/Template"

// A page, a view or a table of pages typed by hand says its components and refs use no service:
// one whose components or refs do is typed by what `Page.template` returns, which says which.
export type Spec<R extends AnyRoute> = Base.Spec<R, ViewTools, never, never>
export type Props<R extends AnyRoute, S extends Base.State> = Base.Props<R, S, ViewTools>
export type View<R extends AnyRoute, S extends Base.State = "ready"> = Base.View<R, S, ViewTools>
export type Input<R extends AnyRoute, S extends Base.State = "ready"> = Base.Input<R, S, ViewTools, never, never>
export type PagesOf<Routes extends AnyRoute> = Base.PagesOf<Routes, ViewTools, never, never>
