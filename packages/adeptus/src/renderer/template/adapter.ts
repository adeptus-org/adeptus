import { Boolean as Bool, Context, Effect, Equal, Match, MutableRef, Option, Predicate, Result, Schema } from "effect"
import { constVoid } from "effect/Function"
import { inspecting } from "./MountInspection"
import type { View } from "../view/View"
import type { AnyReadyProps, ViewTools } from "../view/DomHost"
import { ViewRenderFailed, type RenderedView, type ServerView, type ServerViewInput, type ServerViewTarget } from "../view/ViewRenderer"
import type { ViewRendererShape } from "../view/DomHost"
import { ViewNotRendered } from "../view/ViewNotRendered"
import { describe, isTemplate, renderTemplate } from "./Template"
import { RenderId } from "../Markers"
import type { TemplateView, Writing } from "./Template"
import * as Kept from "./Kept"
import type { InvalidTemplate } from "./errors"
import { mountDescription } from "./TemplateDom"

/** The scope a server's render marked an adopted root with. */
export const scopeOf = (root: Option.Option<Element>): string =>
  Option.getOrElse(Option.flatMap(root, (element) => Option.fromNullishOr(element.getAttribute("data-router-scope"))), () => "")

/** The render that wrote an adopted root, if one did. */
export const renderOf = (root: Option.Option<Element>): Option.Option<RenderId> =>
  Option.flatMap(root, (element) =>
    Option.flatMap(Option.fromNullishOr(element.getAttribute("data-router-render")), (text) => Schema.decodeUnknownOption(RenderId)(text)))

/** Whether a view's props follow its route's changes in place: a ready view's do. */
const follows = <P extends ViewTools>(props: P): props is P & AnyReadyProps =>
  Predicate.hasProperty(props, "onUpdate") && Predicate.isFunction(props.onUpdate)

/** The DOM edge: what failed is thrown, as a view's own code throws, for the outlet to take. */
const atEdge = <A, E>(result: Result.Result<A, E>): A => Result.getOrThrow(result)

/**
 * Mounts a template over the server's HTML for it, if the document has it, or anew;
 * a ready view's is described again each time its route changes in place, and each
 * time another page is drawn under it. Its kept branches belong to its data and query:
 * another of either draws every region again.
 */
const mountTemplate = <P extends ViewTools>(view: TemplateView<P, unknown, unknown>, given: P, adopt: Option.Option<Element>): Node => {
  const cache = Kept.make()
  // Its components find what the mount keeps of them in the services they are drawn with.
  const props: P = { ...given, services: Context.add(given.services, Kept.KeptDrawing, Option.some(cache)) }
  const writing: Writing = { inspecting: inspecting(props.services), render: renderOf(adopt), prefix: scopeOf(adopt), cache: Option.some(cache) }
  const mounted = mountDescription(props, adopt, atEdge(describe(view.describe(props), writing)).node)
  for (const ready of Option.toArray(Option.liftPredicate(props, follows))) {
    /** What the template was last described with, of what changes while it is mounted. */
    const shown = MutableRef.make({ data: ready.data, dataKey: ready.dataKey, resources: ready.resources, search: ready.search, under: ready.under, url: ready.url })
    /** Describes it again with what changed, while it is on screen. */
    const again = (next: Partial<typeof shown.current>, changedInputs: boolean) =>
      Bool.match(props.signal.aborted, {
        onTrue: constVoid,
        onFalse: () => {
          MutableRef.set(shown, { ...MutableRef.get(shown), ...next })
          // The services stay the mount's, which hold what it keeps of the drawing before.
          mounted.update(atEdge(describe(view.describe({ ...props, ...MutableRef.get(shown), services: props.services }), writing, mounted.prior())).node, changedInputs)
        },
      })
    ready.onUpdate((next) => {
      const was = MutableRef.get(shown)
      // New data, search or data key: what was kept of the last draw is stale.
      const changed = was.data !== next.data || was.search !== next.search || was.dataKey.name !== next.dataKey.name
      if (changed) cache.forgetBranches()
      again(next, changed)
    })
    // Told now too, with the page it was just described with: only another is drawn.
    ready.onPage((under) => Bool.match(Equal.equals(MutableRef.get(shown).under, under), {
      onTrue: constVoid,
      // The address of the screen is its page's.
      onFalse: () => again({ under, url: new URL(under.href, ready.url) }, false),
    }))
  }
  return mounted.root
}

/** Both the initial write and the streamed regions cross the same renderer
 * boundary. Direct template APIs keep their more specific InvalidTemplate. */
const failed = (cause: InvalidTemplate) => new ViewRenderFailed({ cause })
const written = (view: RenderedView<InvalidTemplate>): RenderedView => ({
  html: view.html,
  regions: view.regions.map((region) => ({
    ...region,
    html: (state) => Effect.mapError(region.html(state), failed),
  })),
})

/** The router's own renderer: a `DomView` draws itself, a template is mounted and
 * written here, and a view of another family is the app's renderer's. */
export const templateRenderer: ViewRendererShape = {
  mount: <P extends ViewTools>(view: View<P>, props: P, adopt: Option.Option<Element>): Node =>
    Match.valueTags(view, {
      DomView: (own): Node => own.draw(props),
      DescribedView: (other) =>
        Option.match(Option.liftPredicate(other, isTemplate), {
          onSome: (template) => mountTemplate(template, props, adopt),
          onNone: () => atEdge(Result.fail(new ViewNotRendered({ family: other.family }))),
        }),
    }),
  render: <Input extends ServerViewInput>(view: ServerView<NoInfer<Input>>, input: Input, target: ServerViewTarget) =>
    Match.valueTags(view, {
      // Its own DOM code needs a document: written by `DocumentShell.layerDom`, if at all.
      DomView: () => Effect.succeedNone,
      DescribedView: (other) =>
        Option.match(Option.liftPredicate(other, isTemplate), {
          onNone: () => Effect.succeedNone,
          // The router hands each view its own route's input, held here as any route's.
          onSome: (template) => Effect.fromResult(renderTemplate(template, input, target)).pipe(
            Effect.mapError(failed), Effect.map(written), Effect.asSome,
          ),
        }),
    }),
}
