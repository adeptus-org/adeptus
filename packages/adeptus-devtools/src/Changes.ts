import { Array as Arr, Effect, Match, MutableRef } from "effect"
import type { Scope } from "effect"

/** A node that is an element, said as a type. */
export const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE

/**
 * What changed in the document under a root, heard as it changes: each batch of
 * mutations, as the elements it touched. A text node's change is its element's.
 *
 * An attribute that changes again on the same element is not told again until the
 * returned function is called: an animation that sets a style on each frame would
 * otherwise fill the recording by itself. Added and removed nodes and text always are.
 */
export const watch = (
  root: Element,
  changed: (elements: ReadonlyArray<Element>) => void,
): Effect.Effect<() => void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const told = MutableRef.make(new WeakMap<Node, Set<string>>())
      const repeated = ({ attributeName, target }: MutationRecord) => {
        if (attributeName === null) return false
        const names = MutableRef.get(told).get(target) ?? new Set()
        const again = names.has(attributeName)
        MutableRef.get(told).set(target, names.add(attributeName))
        return again
      }
      const view = root.ownerDocument.defaultView
      const observer = new (view?.MutationObserver ?? MutationObserver)((records) => {
        const touched = new Set<Element>()
        for (const record of records) {
          if (repeated(record)) continue
          const target = Match.value(record.target).pipe(
            Match.when(isElement, (element) => element),
            Match.orElse((node) => node.parentElement),
          )
          if (target !== null) touched.add(target)
          Array.from<Node>(record.addedNodes)
            .filter(isElement)
            .forEach((node) => touched.add(node))
        }
        const elements = Array.from(touched)
        if (Arr.isReadonlyArrayNonEmpty(elements)) changed(elements)
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
      return { observer, renew: () => void MutableRef.set(told, new WeakMap()) }
    }),
    ({ observer }) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.map(({ renew }) => renew))
