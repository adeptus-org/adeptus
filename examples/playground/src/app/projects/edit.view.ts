import { Effect } from "effect"
import { Page, SubmitStatus } from "@adeptus/core/web"
import { projectEdit } from "./routes"

const bindSave = Page.ref<HTMLElement>()((root, tools) =>
  Effect.sync(() => {
    const save = root.querySelector("button")!
    const note = root.querySelector<HTMLElement>(".action-status")!
    tools.submitState(save, state => {
      save.disabled = state._tag === "Pending"
      note.toggleAttribute("data-error", state._tag === "Failed")
      note.textContent = SubmitStatus.match(state, {
        Idle: () => "",
        Pending: ({ input }) => `Guardando «${input.title ?? ""}»… El encabezado ya lo muestra.`,
        Succeeded: () => "",
        Failed: ({ message }) => message,
      })
    })
  }))

export const projectEditView = Page.template(projectEdit, (page, { el }) =>
  el("section", { ref: bindSave() },
    el("header", {}, el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Editar título"),
      el("p", { class: "view-description" },
        `Clave en el cache: ${page.dataKey.name}. El encabezado es del layout y comparte esta clave: el cambio se ve ahí al instante, y en el catálogo al volver.`)),
    el("form", { class: "search", method: "post", action: page.href(projectEdit, { id: page.params.id }) },
      el("input", { name: "title", value: page.data.title, "aria-label": "Título" }),
      el("button", { name: "intent", value: "rename" }, "Guardar")),
    el("p", { class: "action-status", role: "status" })))
