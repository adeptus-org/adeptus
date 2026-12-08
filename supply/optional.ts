import type { Page } from "../src/router/web"

/** Nothing drawn: what a template child that may be absent draws when it is. */
export const nothing: Page.TemplateNode = { _tag: "Fragment", children: [] }

/** What a condition draws: nothing when it does not hold (`ui.when`, for helpers given `el` alone). */
export const when = (condition: unknown, draw: () => Page.TemplateNode | string | number): Page.TemplateNode | string | number =>
  condition ? draw() : nothing
