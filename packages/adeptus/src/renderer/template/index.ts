import { Layer } from "effect"
import { ViewRenderer } from "../view/DomHost"
import { templateRenderer } from "./adapter"

/** The router's templates as the app's renderer: what `WebRouter.platform` gives when the app
 * names none, and what a server provides beside its `DocumentShell`. */
export const layer = /*#__PURE__*/ Layer.succeed(ViewRenderer, templateRenderer)
export { templateRenderer as renderer } from "./adapter"
export { InvalidTemplate } from "./errors"
export { elementResource, type ElementResource } from "../../dom/ElementResource"
export { AttributeName, component, Description, describe, ref, renderTemplate, screen, ServiceNotProvided, TagName, template, TemplateFamily, uiIn } from "./Template"
export type { Attributes, Child, ClientNeedsOf, NeedsOf, RefBinding, Resolved, TemplateElement, TemplateNode, TemplateRoot, LocalState, TemplatePage, TemplateScreen, TemplateUI, TemplateView, Uses, UsesOf } from "./Template"
export { htmlOf } from "./TemplateHtml"
export { mountDescription } from "./TemplateDom"
export * as Inspect from "../../dom/TemplateInspection"
export * as ScreenOverrides from "../../dom/outlet/ScreenOverrides"
