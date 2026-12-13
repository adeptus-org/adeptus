import { Array as Arr, Effect, Match, Option } from "effect"
import { constVoid } from "effect/Function"
import type { Scope } from "effect"

/** A node that is an element, said as a type. */
export const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE

/**
 * What changed in the document under a root, heard as it changes: each batch of
 * mutations, as the elements it touched. A text node's change is its element's.
 */
export const watch = (
  root: Element,
  changed: (elements: ReadonlyArray<Element>) => void,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const view = root.ownerDocument.defaultView
      const observer = new (view?.MutationObserver ?? MutationObserver)((records) => {
        const touched = new Set<Element>()
        for (const record of records) {
          const target = Match.value(record.target).pipe(
            Match.when(isElement, (element) => element),
            Match.orElse((node) => node.parentElement),
          )
          Option.match(Option.fromNullOr(target), {
            onSome: (node) => touched.add(node), onNone: constVoid,
          })
          Array.from<Node>(record.addedNodes).filter(isElement).forEach((node) => touched.add(node))
        }
        Option.match(Option.liftPredicate(Array.from(touched), Arr.isReadonlyArrayNonEmpty), {
          onSome: changed, onNone: constVoid,
        })
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
      return observer
    }),
    (observer) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.asVoid)
