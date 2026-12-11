import { Effect } from "effect"
import type { Scope } from "effect"

interface SavedDisplay {
  readonly display: string
  readonly priority: string
  count: number
}

const savedDisplays = new WeakMap<HTMLElement, SavedDisplay>()

/**
 * Where a router's past screen is drawn while it is shown (devtools' time travel): a
 * copy of the root beside it, inert, the live root hidden meanwhile. The live screen
 * keeps running unseen; closing the scope takes the copy away and shows it again.
 *
 * Ref-counted per `root` so consecutive or overlapping time-travel steps never capture
 * `"none !important"` as the original display and never expose both roots at once.
 */
export const beside = (root: HTMLElement): Effect.Effect<HTMLElement, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const existing = savedDisplays.get(root)
      if (existing) {
        existing.count++
      } else {
        savedDisplays.set(root, {
          display: root.style.getPropertyValue("display"),
          priority: root.style.getPropertyPriority("display"),
          count: 1,
        })
      }
      root.style.setProperty("display", "none", "important")
      const copy = root.ownerDocument.createElement(root.localName)
      copy.className = root.className
      copy.inert = true
      copy.setAttribute("data-effect-router-past", "")
      root.after(copy)
      return copy
    }),
    (copy) =>
      Effect.sync(() => {
        copy.remove()
        const saved = savedDisplays.get(root)
        if (!saved) return
        saved.count--
        if (saved.count <= 0) {
          savedDisplays.delete(root)
          if (saved.display === "") root.style.removeProperty("display")
          else root.style.setProperty("display", saved.display, saved.priority)
        }
      }),
  )
