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
      const copy = root.ownerDocument.createElement(root.localName.includes("-") ? "div" : root.localName)
      copy.className = root.className
      copy.inert = true
      copy.setAttribute("data-adeptus-past", "")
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

/** A historical screen is a static DOM snapshot. Replaying the view would run
 * refs, effects and subscriptions against the live services (or released ones).
 * Import into a document without a browsing context so custom elements do not
 * upgrade there. The router's bounded state history owns the lifetime of frames. */
export const history = (root: HTMLElement) => {
  const frames = new WeakMap<object, Element>()
  const detached = root.ownerDocument.implementation.createHTMLDocument("")
  let last: Element | undefined
  let dirty = true
  const Observer = root.ownerDocument.defaultView?.MutationObserver
  const changes =
    Observer &&
    new Observer(() => {
      dirty = true
    })
  changes?.observe(root, { childList: true, subtree: true, attributes: true, characterData: true })
  const capture = (state: object) => {
    const pending = changes?.takeRecords()
    if (!last || dirty || !pending || pending.length > 0) {
      last = detached.importNode(root, true)
      // A deep clone can carry both the default and the current input value.
      // Do not retain credentials or hidden form fields in the history buffer.
      for (const field of last.querySelectorAll("input,script,template")) {
        const type = field.getAttribute("type")?.toLowerCase()
        if (field.localName !== "input" || type === "password" || type === "hidden") field.remove()
      }
      dirty = false
    }
    frames.set(state, last)
  }
  const show = (state: object) =>
    Effect.gen(function* () {
      const frame = frames.get(state)
      const copy = yield* beside(root)
      if (!frame) {
        copy.textContent = "No DOM snapshot was recorded for this step."
        return
      }
      const snapshot = detached.importNode(frame, true)
      // Inert suppresses user interaction, not script execution, custom element
      // callbacks, autofocus, or membership in the live form's radio groups.
      for (const element of snapshot.querySelectorAll("*")) {
        if (
          element.localName.includes("-") ||
          element.matches("script,style,link,base,meta,iframe,object,embed,[is]")
        ) {
          element.remove()
          continue
        }
        for (const name of element.getAttributeNames()) {
          if (
            name.startsWith("on") ||
            name === "id" ||
            name === "form" ||
            name === "name" ||
            name === "autofocus" ||
            name === "autoplay"
          ) {
            element.removeAttribute(name)
          }
        }
      }
      copy.setAttribute("aria-hidden", "true")
      if (frame.hasAttribute("data-route")) copy.dataset.route = frame.getAttribute("data-route") ?? ""
      copy.replaceChildren(...Array.from(snapshot.childNodes))
    })
  return {
    capture,
    show,
    close: () => {
      changes?.disconnect()
      last = undefined
    },
  }
}
