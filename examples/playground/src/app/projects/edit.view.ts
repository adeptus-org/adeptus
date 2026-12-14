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
        Pending: ({ input }) => `Saving “${input.title ?? ""}”… The heading already shows the new title.`,
        Succeeded: () => "",
        Failed: ({ message }) => message,
      })
    })
  }))

export const projectEditView = Page.template(projectEdit, (page, { el }) =>
  el("section", { ref: bindSave() },
    el("header", {}, el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Edit title"),
      el("p", { class: "view-description" },
        `The editor and the layout share the cache key ${page.dataKey.name}. The heading updates immediately. The catalog shows the new title when you return.`)),
    el("form", { class: "search", method: "post", action: page.href(projectEdit, { id: page.params.id }) },
      el("input", { name: "title", value: page.data.title, "aria-label": "Title" }),
      el("button", { name: "intent", value: "rename" }, "Save")),
    el("p", { class: "action-status", role: "status" })))
