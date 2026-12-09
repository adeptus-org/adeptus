import { Layer } from "effect"
import { ViewRenderer } from "../ViewRenderer"
import { templateRenderer } from "./adapter"

/** The renderer the app has when it provides none: here to put it back under another. */
export const layer = Layer.succeed(ViewRenderer, templateRenderer)
export { templateRenderer as renderer } from "./adapter"
export { InvalidTemplate } from "./errors"
export { AttributeName, Description, describe, renderTemplate, screen, TagName, template, TemplateFamily } from "./Template"
export type { Attributes, Child, TemplateElement, TemplateNode, TemplatePage, TemplateScreen, TemplateUI, TemplateView } from "./Template"
export { htmlOf } from "./TemplateHtml"
