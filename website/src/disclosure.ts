import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { Collapsible } from "@adeptus/ui/collapsible"

/** A panel that drops below its button, as the mobile menu and the page's outline do.
 * It closes when a link in it is followed, on Escape, which gives the focus back to
 * its button, and on a click outside it. Its links stay in the document while it is
 * closed, for find in page and for readers without scripts. */
export function dropdown<N, C>(
  ui: Page.TemplateUI,
  options: {
    readonly handle: ReturnType<typeof Collapsible.local>
    readonly open: boolean
    readonly setOpen: (open: boolean) => Effect.Effect<void>
    readonly class: string
    readonly label?: string
    readonly trigger: ReadonlyArray<Child<N, C>>
    readonly panel: ReadonlyArray<Child<N, C>>
  },
) {
  const { handle, open, setOpen } = options
  return handle.render({ open, onOpenChange: setOpen }, () =>
    Collapsible.Root(
      ui,
      handle,
      {
        attrs: {
          class: options.class,
          on: {
            keydown: (event) => {
              if (event.key !== "Escape" || !open) return
              event.preventDefault()
              const button = event.currentTarget instanceof HTMLElement ? event.currentTarget.firstElementChild : null
              return setOpen(false).pipe(
                Effect.andThen(Effect.sync(() => button instanceof HTMLElement && button.focus())),
              )
            },
          },
        },
      },
      Collapsible.Trigger(
        ui,
        handle,
        { attrs: { class: "dropdown-trigger", "aria-label": options.label } },
        ...options.trigger,
      ),
      Collapsible.Panel(
        ui,
        handle,
        {
          slotProps: { hiddenUntilFound: true },
          attrs: {
            class: "dropdown-panel",
            on: {
              click: (event) =>
                event.target instanceof Element && event.target.closest("a") ? setOpen(false) : undefined,
            },
          },
        },
        ...options.panel,
      ),
      ...(open
        ? [ui.el("div", { class: "dropdown-scrim", "aria-hidden": "true", on: { click: () => setOpen(false) } })]
        : []),
    ),
  )
}
