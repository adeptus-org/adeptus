import { Effect } from "effect"
import { Page } from "@adeptus/core/web"

/**
 * Attaches local pending-navigation feedback (`data-link-state` + `aria-busy`) to any
 * `<a>` element while a `when-ready` navigation is in flight.
 */
export const linkPendingRef = Page.ref<HTMLAnchorElement, { readonly href: string; readonly key: string }>()(
  (link, { href, key }, tools, signal) =>
    Effect.sync(() => {
      tools.linkState(
        href,
        (state) => {
          link.dataset.linkState = state._tag
          if (state._tag === "Loading") link.setAttribute("aria-busy", "true")
          else link.removeAttribute("aria-busy")
        },
        { key, until: signal },
      )
    }),
)
