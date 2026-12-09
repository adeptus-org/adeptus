import { Layer } from "effect"
import { Session } from "../../src"
import { Renderer } from "../../src/advanced"
import * as TemplateRenderer from "../../src/renderer/template"
import type { ViewRenderer } from "../../src/renderer/view/ViewRenderer"

/** What a router with no document asks for besides its routes' services: no session,
 * nothing drawing its screens, and the router's templates for whatever mounts views. */
export const headless = Layer.mergeAll(Session.anonymous, Renderer.headless, TemplateRenderer.layer)

/** Nothing drawing the screens, and the templates for whatever mounts views: what
 * `headless` gives besides its session, beside a session of a test's own. */
export const drawsNothing = Layer.mergeAll(Renderer.headless, TemplateRenderer.layer)

/** What `drawsNothing` provides, for a test's own runner to say it asks for. */
export type Drawing = Renderer.Renderer | ViewRenderer
