import { Layer } from "effect"
import { ViewRenderer } from "../ViewRenderer"
import { templateRenderer } from "./adapter"

/** The same renderer used when the application supplies no ViewRenderer layer. */
export const layer = Layer.succeed(ViewRenderer, templateRenderer)
export { templateRenderer as renderer } from "./adapter"
export { screen, template } from "./Template"
export type { Attributes, TemplateElement, TemplateNode, TemplatePage, TemplateScreen, TemplateUI } from "./Template"
