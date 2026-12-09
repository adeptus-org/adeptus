import { Layer } from "effect"
import { ViewRenderer } from "../view/ViewRenderer"
import { templateRenderer } from "./adapter"

/** The router's templates as the app's renderer: what `WebRouter.platform` gives when the app
 * names none, and what a server provides beside its `DocumentShell`. */
export const layer = Layer.succeed(ViewRenderer, templateRenderer)
export { templateRenderer as renderer } from "./adapter"
export { InvalidTemplate } from "./errors"
export { AttributeName, Description, describe, renderTemplate, screen, TagName, template, TemplateFamily } from "./Template"
export type { Attributes, Child, TemplateElement, TemplateNode, TemplatePage, TemplateScreen, TemplateUI, TemplateView } from "./Template"
export { htmlOf } from "./TemplateHtml"
