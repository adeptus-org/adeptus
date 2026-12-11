import { Effect } from "effect"
import { LinkStatus } from "effect-router"
import { Page } from "effect-router/web"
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
    tools.linkState(href, state => {
      const failed = state._tag === "Failed"
      item.dataset.status = failed ? "error" : state._tag === "Loading" ? "loading" : "idle"
      message.textContent = LinkStatus.match(state, { Idle: () => "", Loading: () => "Cargando proyecto…", Failed: ({ message }) => message })
      message.toggleAttribute("data-error", failed)
      feedback.toggleAttribute("data-idle", state._tag === "Idle")
      if (!failed && item.ownerDocument.activeElement === retry) anchor.focus({ preventScroll: true })
      retry.style.visibility = failed ? "visible" : "hidden"
    }, { key, until: signal })
  }))

// Keying by id and artwork keeps a card's link feedback with its route after a search.
export const catalogView = Page.template(catalog, (page, { el, when }) => {
  const cards = page.data.map(card => {
    const key = `catalogo-${card.artwork}`
    return el("li", { class: "project-card", key: `${card.id}:${card.artwork}`, "data-project": card.artwork, "data-status": "idle", ref: bindCard() },
      el("a", { href: page.href(project, { id: card.id }), "data-router-link": key, "aria-describedby": `status-${key}`, class: "project-link" },
        projectArt(el, card.artwork, { "data-router-flight": "project-art" }),
        el("span", { class: "project-copy" }, el("strong", { class: "project-title" }, card.title), el("span", { class: "project-subtitle" }, card.discipline)),
        el("span", { class: "project-action", "aria-hidden": "true" }, "→")),
      el("div", { class: "card-feedback", "data-idle": "" },
        el("span", { class: "feedback-message", role: "status", id: `status-${key}` }),
        el("button", { class: "retry-button", type: "button", style: "visibility: hidden" }, "Reintentar")))
  })
  return el("section", {},
    el("header", { class: "view-heading" }, heading(el, "Proyectos"), el("p", { class: "view-description" }, "Selecciona un proyecto para abrir su ficha.")),
    el("form", { class: "search", action: "/", method: "get" }, el("input", { name: "q", placeholder: "Buscar por título", value: page.search.q ?? "" }),
      el("button", {}, "Buscar")),
    el("ul", { class: "project-list" }, ...cards, when(cards.length === 0, () => el("li", { class: "view-description" }, "Ningún proyecto coincide."))),
    el("nav", { class: "anchors" }, el("a", { href: "#final", "data-router-link": "ancla-final" }, "Ir al final de la página ↓")),
    el("section", { class: "filler" }, ...Array.from({ length: 12 }, (_, i) =>
      el("p", {}, `Párrafo ${i + 1} de relleno, para que la página sea larga y el scroll se note al volver con Atrás.`)),
    el("h2", { class: "detail-heading", id: "final" }, "Final de la página"),
    el("a", { href: "#", "data-router-link": "ancla-arriba" }, "Volver arriba ↑")))
})
