import { Effect } from "effect"
import type { View, ViewTools } from "../../web/View"
import type { RegionWriter, ServerViewInput, ServerViewTarget, ViewRendererShape } from "../ViewRenderer"

export const templateId = Symbol("Page.template")

export interface TemplateRenderOptions {
  readonly regionPrefix?: string
  readonly slots?: ServerViewTarget["slots"]
}

interface TemplateView<P> {
  readonly render: (props: ServerViewInput, render: string, options?: TemplateRenderOptions) => {
    readonly html: string; readonly regions: readonly RegionWriter[]
  }
  readonly mount: (props: P, existingRoot: Element) => Node
}

const isTemplate = <P>(view: View<P>): view is View<P> & TemplateView<P> => templateId in view

/** The built-in backend for Page.template, Page.screen and imperative DOM views. */
export const templateRenderer = {
  mount<P extends ViewTools>(view: View<P>, props: P, existing?: Element) {
    return existing && isTemplate(view) ? view.mount(props, existing) : view(props)
  },
  render(view: View<never>, props: ServerViewInput, target: ServerViewTarget) {
    return Effect.sync(() => isTemplate(view)
      ? view.render(props, target.render, { regionPrefix: target.scope, slots: target.slots })
      : undefined)
  },
} satisfies ViewRendererShape
