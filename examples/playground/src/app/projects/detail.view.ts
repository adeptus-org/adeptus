import { Effect } from "effect"
import { SubmitStatus, Page } from "@adeptus/core/web"
import { project } from "./routes"
import type { ProjectSection } from "./routes"

const names: readonly ProjectSection[] = ["notes", "members"]

const bindSubmitters = Page.ref<HTMLFormElement>()((form, tools) =>
  Effect.sync(() => {
    for (const name of ["heart", "toggle"]) {
      const button = form.querySelector<HTMLButtonElement>(`.favorite-${name}`)!
      const status = form.querySelector<HTMLElement>(`.source-status[data-for="${name}"]`)!
      const retry = form.querySelector<HTMLButtonElement>(`.source-retry[data-for="${name}"]`)!
      tools.submitState(button, state => {
        status.textContent = SubmitStatus.match(state, { Idle: () => "", Pending: () => "Guardando…", Succeeded: () => "", Failed: ({ message }) => message })
        status.toggleAttribute("data-error", state._tag === "Failed")
        retry.hidden = state._tag !== "Failed"
        retry.onclick = state._tag === "Failed" ? state.retry : null
      })
    }
  }))

const bindSections = Page.ref<HTMLElement, { readonly id: typeof project.params.Type["id"] }>()(
  (root, { id }, tools, signal) =>
    Effect.sync(() => {
      // Toggle is also delivered when history restores the reflected open attribute.
      root.addEventListener("toggle", () => {
        const open = names.filter(name => root.querySelector<HTMLDetailsElement>(`[data-section="${name}"]`)?.open)
        const selected = (root.dataset.open || "").split(",").filter(Boolean)
        if (selected.length === open.length && open.every(name => selected.includes(name))) return
        const href = tools.href(project, { id }, { search: { open: open.length ? open : undefined } })
        tools.navigate(href, { history: "replace" })
      }, { capture: true, signal })
    }),
)

export const projectView = Page.template(project, (page, ui) => {
  const { el } = ui
  const { data } = page
  const section = (name: ProjectSection, title: string, pending: string) => el("details", {
    class: "notes-section", "data-section": name, open: (page.search.open ?? []).includes(name),
  }, el("summary", { class: "notes-title" }, title), ui.stream(page.resources[name], {
    loading: () => el("span", { class: "resource-state" }, pending),
    error: error => el("span", { class: "resource-state", "data-error": "" }, error.message),
    ready: items => el("ul", { class: "note-list" }, ...items.map(item => el("li", { class: "note-item" }, item))),
  }, { class: "notes-content", "aria-live": "polite" }))

  function feedback(name: string) {
    return [
      el("span", { class: "action-status source-status", role: "status", "data-for": name }),
      el("button", { class: "source-retry", type: "button", hidden: true, "data-for": name }, "Reintentar"),
    ]
  }

  return el("section", {
    "data-open": (page.search.open ?? []).join(","),
    ref: bindSections({ id: page.params.id }),
  },
  el("div", { class: "detail-body" },
    el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Resumen"),
    el("p", { class: "detail-summary" }, data.summary),
    el("dl", { class: "detail-meta" },
      el("div", {}, el("dt", { class: "meta-label" }, "Año"), el("dd", { class: "meta-value" }, data.year)),
      el("div", {}, el("dt", { class: "meta-label" }, "Favorito"), el("dd", { class: "meta-value" }, data.favorite ? "Sí" : "No"))),
    el("form", { class: "search favorite-form", method: "post", action: page.href(project, { id: page.params.id }), ref: bindSubmitters() },
      el("input", { type: "hidden", name: "intent", value: "favorite" }),
      el("button", { class: "favorite-heart", name: "intent", value: "favorite", "aria-label": "Favorito" }, data.favorite ? "♥" : "♡"),
      ...feedback("heart"),
      el("input", { name: "note", placeholder: "Nota (Enter envía con ♥)", "aria-label": "Nota" }),
      el("button", { class: "favorite-toggle", name: "intent", value: "favorite" }, data.favorite ? "Quitar de favoritos" : "Marcar como favorito"),
      ...feedback("toggle"))),
  section("notes", "Notas del proyecto", "Cargando notas…"),
  section("members", "Equipo", "Cargando equipo…"))
})
