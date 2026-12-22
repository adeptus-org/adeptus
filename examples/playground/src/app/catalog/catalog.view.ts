import { Effect, Match } from "effect"
import { LinkStatus } from "@adeptus/core"
import { Navigator, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import { project } from "../projects/routes"
import type { ProjectCard } from "../projects/domain"
import { heading, projectArt } from "../ui/template"
import { catalog } from "./routes"

interface CardState {
  readonly link: LinkStatus
  readonly retry: ReturnType<typeof Button.local>
}

/** Tells the card how its link goes, for as long as the card is in the list. */
const followLink = Page.ref<
  HTMLLIElement,
  {
    readonly href: string
    readonly key: string
    readonly update: (change: (s: CardState) => CardState) => Effect.Effect<void>
  }
>()((_, { href, key, update }, tools, signal) =>
  Effect.sync(() =>
    tools.linkState(href, (link) => tools.run(update((s) => ({ ...s, link }))), { key, until: signal }),
  ),
)

/** Once the link no longer failed, the focus its retry had goes back to the link. */
const keepFocus = Page.ref<HTMLAnchorElement, boolean>()((anchor, failed) =>
  Effect.sync(() => {
    const active = anchor.ownerDocument.activeElement
    if (!failed && active !== null && active !== anchor && anchor.parentElement?.contains(active))
      anchor.focus({ preventScroll: true })
  }),
)

const ProjectCardItem = Page.component(
  {
    uses: { navigator: Navigator },
    state: (): CardState => ({ link: { _tag: "Idle" }, retry: Button.local({ id: "catalog-retry" }) }),
  },
  (
    { card, href, linkKey }: { readonly card: ProjectCard; readonly href: string; readonly linkKey: string },
    { navigator },
    ui,
  ) => {
    const { link, retry } = ui.state.value
    const failed = link._tag === "Failed"
    return ui.el(
      "li",
      {
        class: "project-card",
        "data-project": card.artwork,
        "data-status": Match.valueTags(link, { Idle: () => "idle", Loading: () => "loading", Failed: () => "error" }),
        ref: followLink({ href, key: linkKey, update: ui.state.update }),
      },
      ui.el(
        "a",
        {
          href,
          "data-router-link": linkKey,
          "aria-describedby": `status-${linkKey}`,
          class: "project-link",
          ref: keepFocus(failed),
        },
        projectArt(ui.el, card.artwork, { "data-router-flight": "project-art" }),
        ui.el(
          "span",
          { class: "project-copy" },
          ui.el("strong", { class: "project-title" }, card.title),
          ui.el("span", { class: "project-subtitle" }, card.discipline),
        ),
        ui.el("span", { class: "project-action", "aria-hidden": "true" }, "→"),
      ),
      ui.el(
        "div",
        { class: "card-feedback", "data-idle": link._tag === "Idle" },
        ui.el(
          "span",
          { class: "feedback-message", role: "status", id: `status-${linkKey}`, "data-error": failed },
          LinkStatus.match(link, {
            Idle: () => "",
            Loading: () => "Loading project…",
            Failed: ({ message }) => message,
          }),
        ),
        retry.render({}, () =>
          Button.Root(
            ui,
            retry,
            {
              attrs: {
                class: "retry-button",
                style: `visibility: ${failed ? "visible" : "hidden"}`,
                on: { click: () => navigator.go(href, { key: linkKey }) },
              },
            },
            "Retry",
          ),
        ),
      ),
    )
  },
)

/** The search's field, drawn anew with each search the address holds. */
const SearchField = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "catalog-search" }),
      submit: Button.local({ id: "catalog-search-submit", type: "submit" }),
    }),
  },
  ({ q }: { readonly q: string }, _, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "form",
      { class: "search", action: "/", method: "get" },
      field.render({ defaultValue: q }, () =>
        Input.Root(ui, field, {
          attrs: { name: "q", value: q, placeholder: "Search by title", "aria-label": "Search by title" },
        }),
      ),
      submit.render({}, () => Button.Root(ui, submit, {}, "Search")),
    )
  },
)

// Keying by id and artwork keeps a card's link feedback with its route after a search.
export const catalogView = Page.template(catalog, (page, ui) => {
  const { el } = ui
  const cards = page.data.map((card) => {
    return ProjectCardItem(ui, {
      key: `${card.id}:${card.artwork}`,
      card,
      href: page.href(project, { id: card.id }),
      linkKey: `catalog-${card.artwork}`,
    })
  })
  const q = page.search.q ?? ""
  return el(
    "section",
    {},
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Projects"),
      el("p", { class: "view-description" }, "Choose a project to see its details."),
    ),
    SearchField(ui, { key: `q:${q}`, q }),
    el(
      "ul",
      { class: "project-list" },
      ...cards,
      ui.when(cards.length === 0, () => el("li", { class: "view-description" }, "No projects match your search.")),
    ),
    el(
      "nav",
      { class: "anchors" },
      el("a", { href: "#final", "data-router-link": "jump-to-bottom" }, "Jump to the bottom ↓"),
    ),
    el(
      "section",
      { class: "filler" },
      ...Array.from({ length: 12 }, (_, i) =>
        el(
          "p",
          {},
          `Paragraph ${i + 1}. Open a project, then use Back to see how the browser restores your scroll position.`,
        ),
      ),
      el("h2", { class: "detail-heading", id: "final" }, "End of page"),
      el("a", { href: "#", "data-router-link": "back-to-top" }, "Back to top ↑"),
    ),
  )
})
