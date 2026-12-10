import { Boolean as Bool, Effect, Match, MutableHashMap, MutableRef, Option, Predicate, Result, Schema } from "effect"
import type { View } from "../view/View"
import type { AnyReadyProps, ViewTools } from "../../dom/DomView"
import type { ServerView, ServerViewInput, ServerViewTarget } from "../view/ViewRenderer"
import type { ViewRendererShape } from "../../dom/DomView"
import { ViewNotRendered } from "../view/ViewNotRendered"
import { describe, isTemplate, renderTemplate } from "./Template"
import { RenderId } from "../Markers"
import type { BranchCache, TemplateView, Writing } from "./Template"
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
 * a ready view's is described again each time its route changes in place. Its kept
 * branches belong to its data and query: another of either draws every region again.
 */
const mountTemplate = <P extends ViewTools>(view: TemplateView<P, unknown>, props: P, adopt: Option.Option<Element>): Node => {
  const cache: BranchCache = MutableHashMap.empty()
  const writing: Writing = { render: renderOf(adopt), prefix: scopeOf(adopt), cache: Option.some(cache) }
  const mounted = mountDescription(props, adopt, atEdge(describe(view.describe(props), writing)).node)
  for (const ready of Option.toArray(Option.liftPredicate(props, follows))) {
    const last = MutableRef.make({ data: ready.data, search: ready.search })
    ready.onUpdate((next) => {
      if (props.signal.aborted) return
      const was = MutableRef.get(last)
      const changed = was.data !== next.data || was.search !== next.search
      Bool.match(changed, { onTrue: () => MutableHashMap.clear(cache), onFalse: () => undefined })
      MutableRef.set(last, { data: next.data, search: next.search })
      mounted.update(atEdge(describe(view.describe({ ...props, ...next }), writing)).node, changed)
    })
  }
  return mounted.root
}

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
          onSome: (template) => Effect.asSome(Effect.fromResult(renderTemplate(template, input, target))),
        }),
    }),
}
