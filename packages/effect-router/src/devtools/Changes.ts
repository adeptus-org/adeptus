import { Effect } from "effect"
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
          const target = isElement(record.target) ? record.target : record.target.parentElement
          if (target !== null) touched.add(target)
          record.addedNodes.forEach((node) => {
            if (isElement(node)) touched.add(node)
          })
        }
        if (touched.size > 0) changed(Array.from(touched))
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
      return observer
    }),
    (observer) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.asVoid)
