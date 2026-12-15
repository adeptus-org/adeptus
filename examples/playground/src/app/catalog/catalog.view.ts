import { Effect } from "effect"
import { LinkStatus } from "@adeptus/core"
import { Page } from "@adeptus/core/web"
import { project } from "../projects/routes"
import { heading, projectArt } from "../ui/template"
import { catalog } from "./routes"

const bindCard = Page.ref<HTMLLIElement>()((item, tools, signal) =>
  Effect.sync(() => {
    const anchor = item.querySelector("a")!
    const href = anchor.getAttribute("href")!
    const key = anchor.dataset.routerLink!
    const feedback = item.querySelector<HTMLElement>(".card-feedback")!
    const message = item.querySelector<HTMLElement>(".feedback-message")!
    const retry = item.querySelector("button")!
    retry.addEventListener("click", () => tools.navigate(href, { key }), { signal })
    tools.linkState(
      href,
      (state) => {
        const failed = state._tag === "Failed"
        item.dataset.status = failed ? "error" : state._tag === "Loading" ? "loading" : "idle"
        message.textContent = LinkStatus.match(state, {
          Idle: () => "",
          Loading: () => "Loading project…",
          Failed: ({ message }) => message,
        })
        message.toggleAttribute("data-error", failed)
        feedback.toggleAttribute("data-idle", state._tag === "Idle")
        if (!failed && item.ownerDocument.activeElement === retry) anchor.focus({ preventScroll: true })
        retry.style.visibility = failed ? "visible" : "hidden"
      },
      { key, until: signal },
    )
  }),
)

// Keying by id and artwork keeps a card's link feedback with its route after a search.
export const catalogView = Page.template(catalog, (page, { el, when }) => {
  const cards = page.data.map((card) => {
    const key = `catalog-${card.artwork}`
    return el(
      "li",
      {
        class: "project-card",
        key: `${card.id}:${card.artwork}`,
        "data-project": card.artwork,
        "data-status": "idle",
        ref: bindCard(),
      },
      el(
        "a",
        {
          href: page.href(project, { id: card.id }),
          "data-router-link": key,
          "aria-describedby": `status-${key}`,
          class: "project-link",
        },
        projectArt(el, card.artwork, { "data-router-flight": "project-art" }),
        el(
          "span",
          { class: "project-copy" },
          el("strong", { class: "project-title" }, card.title),
          el("span", { class: "project-subtitle" }, card.discipline),
        ),
        el("span", { class: "project-action", "aria-hidden": "true" }, "→"),
      ),
      el(
        "div",
        { class: "card-feedback", "data-idle": "" },
        el("span", { class: "feedback-message", role: "status", id: `status-${key}` }),
        el("button", { class: "retry-button", type: "button", style: "visibility: hidden" }, "Retry"),
      ),
    )
  })
  return el(
    "section",
    {},
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Projects"),
      el("p", { class: "view-description" }, "Choose a project to see its details."),
    ),
    el(
      "form",
      { class: "search", action: "/", method: "get" },
      el("input", { name: "q", placeholder: "Search by title", value: page.search.q ?? "" }),
      el("button", {}, "Search"),
    ),
    el(
      "ul",
      { class: "project-list" },
      ...cards,
      when(cards.length === 0, () => el("li", { class: "view-description" }, "No projects match your search.")),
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
