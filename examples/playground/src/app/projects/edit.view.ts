import { Match, Schema } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import { ChangeRefused } from "./domain"
import { projectEdit } from "./routes"

const failures: ReadonlyArray<string> = ["Invalid", "Refused", "Failed"]

/** The title's form: its Save button is disabled while the rename runs. */
const RenameForm = Page.component(
  {
    uses: { status: RouterStatus },
    state: () => ({
      field: Input.local({ id: "edit-title" }),
      save: Button.local({ id: "save-title", type: "submit" }),
    }),
    follows: ({ status }) => ({ rename: status.action(projectEdit, "rename") }),
  },
  (
    {
      title,
      action,
      intent,
    }: { readonly title: string; readonly action: string; readonly intent: { name: "intent"; value: "rename" } },
    _,
    ui,
    { rename },
  ) => {
    const { field, save } = ui.state.value
    return ui.el(
      "form",
      { class: "search", method: "post", action },
      field.render({ defaultValue: title }, () =>
        Input.Root(ui, field, { attrs: { name: "title", value: title, "aria-label": "Title" } }),
      ),
      save.render({ disabled: rename._tag === "Pending" }, () => Button.Root(ui, save, { attrs: intent }, "Save")),
    )
  },
)

/** What became of the last rename. */
const RenameStatus = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ rename: status.action(projectEdit, "rename") }) },
  (_: {}, __, ui, { rename }) =>
    ui.el(
      "p",
      { class: "action-status", role: "status", "data-error": failures.includes(rename._tag) },
      Match.valueTags(rename, {
        Idle: () => "",
        Pending: ({ input }) => `Saving “${input.title ?? ""}”… The heading already shows the new title.`,
        Succeeded: () => "",
        Invalid: ({ issues }) => issues.map((issue) => issue.message).join(" "),
        Refused: ({ error }) => (Schema.is(ChangeRefused)(error) ? error.message : "The change was refused."),
        Failed: ({ message }) => message,
      }),
    ),
)

export const projectEditView = Page.template(projectEdit, (page, ui) =>
  ui.el(
    "section",
    {},
    ui.el(
      "header",
      {},
      ui.el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Edit title"),
      ui.el(
        "p",
        { class: "view-description" },
        `The editor and the layout share the cache key ${page.dataKey.name}. The heading updates immediately. The catalog shows the new title when you return.`,
      ),
    ),
    RenameForm(ui, {
      title: page.data.title,
      action: page.href(projectEdit, { id: page.params.id }),
      intent: page.intent("rename"),
    }),
    RenameStatus(ui, {}),
  ),
)
