import { Effect } from "effect"
import type { Scope } from "effect"

/**
 * Where a router's past screen is drawn while it is shown (devtools' time travel): a
 * copy of the root beside it, inert, the live root hidden meanwhile. The live screen
 * keeps running unseen; closing the scope takes the copy away and shows it again.
 */
export const beside = (root: HTMLElement): Effect.Effect<HTMLElement, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const copy = root.ownerDocument.createElement(root.localName)
      copy.className = root.className
      copy.inert = true
      copy.setAttribute("data-effect-router-past", "")
      // By its style, not `hidden`: the page's own CSS may give the root a display.
      const display = root.style.getPropertyValue("display")
      const priority = root.style.getPropertyPriority("display")
      root.style.setProperty("display", "none", "important")
      root.after(copy)
      return { copy, display, priority }
    }),
    ({ copy, display, priority }) =>
      Effect.sync(() => {
        copy.remove()
        if (display === "") root.style.removeProperty("display")
        else root.style.setProperty("display", display, priority)
      }),
  ).pipe(Effect.map(({ copy }) => copy))
