import { Effect, Match, Option, Schema, Predicate } from "effect"
import { Route, type ActionStatus, type QueryContext } from "@adeptus/core"
import { App, Form, Page, RouterStatus } from "@adeptus/core/web"
import { MyTasks, TaskById } from "./queries"
import { createTask, editTask, removeTask, signIn, signOut, TaskId, TaskNotFound, toggleTask, type Task } from "./tasks"
import { browserSession, browserViewer, requireViewer, signedIn } from "./viewer"

export { queries } from "./queries"

/** The browser's session and viewer. The server gives its own in `app.server.ts`. */
export const client = { session: browserSession, provide: browserViewer }

// After a navigation the router focuses the element marked data-router-focus.
const focusHere = { tabindex: "-1", "data-router-focus": "" }

type Field = ReturnType<typeof Form.field>
type Status = ActionStatus<unknown>

/** A labelled control with the issues the last submission found in it. */
const labelled = (ui: Page.TemplateUI, label: string, field: Field, control: Page.TemplateRoot) =>
  ui.el(
    "div",
    { class: "field" },
    ui.el("label", { for: field.control.id }, label),
    control,
    ui.when(field.invalid, () =>
      ui.el("span", { id: field.messageId, class: "issue" }, field.issues.map((issue) => issue.message).join(" ")),
    ),
  )

/** What an input says besides its name and id: its type, value or autofill hint. */
interface InputAttributes {
  readonly type?: string
  readonly value?: string
  readonly autocomplete?: string
}

const input = (ui: Page.TemplateUI, label: string, field: Field, attributes: InputAttributes) =>
  labelled(ui, label, field, ui.el("input", { ...field.control, ...attributes }))

/** What a form's status line says: nothing while idle, and a refusal's own message.
 * Refused fields say why next to themselves. */
const said = (status: Status, pending: string, done: string) =>
  Match.valueTags(status, {
    Idle: () => "",
    Pending: () => pending,
    Invalid: () => "Check the highlighted fields.",
    Refused: ({ error }) => (Predicate.hasProperty(error, "message") ? String(error.message) : "That was refused."),
    Failed: ({ message }) => message,
    Succeeded: () => done,
  })

// ---------------------------------------------------------------- Sign in

const SignInFields = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(login, "signIn") }),
  },
  (_, __, ui, { action }) =>
    ui.el(
      "div",
      { class: "fields" },
      input(ui, "User name", Form.field(action, { name: "name", id: "sign-in-name" }), { autocomplete: "username" }),
      input(ui, "Password", Form.field(action, { name: "password", id: "sign-in-password" }), {
        type: "password",
        autocomplete: "current-password",
      }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Signing in…", "")),
    ),
)

export const login = Page.define({
  path: "/login",
  // A signed-in visitor has nothing to do here.
  guard: () =>
    Effect.flatMap(signedIn, Option.match({ onNone: () => Effect.void, onSome: () => Route.redirect("/tasks") })),
  actions: { signIn },
  head: () => ({ title: "Sign in · Tasks" }),
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el(
      "section",
      { class: "card narrow" },
      ui.el("h1", focusHere, "Sign in"),
      ui.el("p", { class: "muted" }, "Try ada / lovelace-1815 or grace / hopper-1906."),
      ui.el(
        "form",
        { method: "post", class: "stack" },
        SignInFields(ui, {}),
        ui.el("button", page.intent("signIn"), "Sign in"),
      ),
    ),
})

// ---------------------------------------------------------------- Task list

const NewTaskFields = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(list, "create") }),
  },
  (_, __, ui, { action }) =>
    ui.el(
      "div",
      { class: "fields" },
      input(ui, "New task", Form.field(action, { name: "title", id: "new-title" }), {}),
      input(ui, "Due", Form.field(action, { name: "due", id: "new-due" }), { type: "date" }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Adding…", "")),
    ),
)

const ListFeedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ toggle: status.action(list, "toggle"), remove: status.action(list, "remove") }),
  },
  (_, __, ui, { toggle, remove }) =>
    ui.el("p", { class: "status", role: "status" }, said(toggle, "", "") || said(remove, "Deleting…", "")),
)

/** The buttons of one row: each names its intent, checked against the list's actions. */
interface RowIntents {
  readonly toggle: { readonly name: string; readonly value: string }
  readonly remove: { readonly name: string; readonly value: string }
}

/** A task drawn before the server has given it an id. */
const pendingId = "pending"

/** One task. A task still being created has no address and nothing to press yet. */
const row = (ui: Page.TemplateUI, intents: RowIntents, href: string, task: Task) => {
  const pending = task.id === pendingId
  return ui.el(
    "li",
    { key: task.id, class: task.done ? "task done" : "task", "aria-busy": pending ? "true" : undefined },
    ui.el(
      "form",
      { method: "post" },
      ui.el("input", { type: "hidden", name: "id", value: task.id }),
      ui.el("input", { type: "hidden", name: "done", value: task.done ? "false" : "true" }),
      ui.el(
        "button",
        {
          ...intents.toggle,
          class: "check",
          disabled: pending,
          "aria-label": (task.done ? "Reopen " : "Complete ") + task.title,
          "aria-pressed": task.done ? "true" : "false",
        },
        task.done ? "✓" : "",
      ),
    ),
    pending ? ui.el("span", {}, task.title) : ui.el("a", { href }, task.title),
    ui.when(task.due !== "", () => ui.el("time", { datetime: task.due }, task.due)),
    ui.el(
      "form",
      { method: "post" },
      ui.el("input", { type: "hidden", name: "id", value: task.id }),
      ui.el(
        "button",
        { ...intents.remove, class: "quiet", disabled: pending, "aria-label": "Delete " + task.title },
        "Delete",
      ),
    ),
  )
}

export const list = Page.define({
  path: "/tasks",
  query: () => Route.query(MyTasks, {}),
  // Each change shows at once and is withdrawn if the server refuses it. The same
  // contracts are bound on the server in `tasks.actions.server.ts`.
  actions: ({ action }) => ({
    create: action({
      ...createTask,
      optimistic: ({ data, input }) => [
        ...data,
        { id: pendingId, title: input.title, notes: "", due: input.due, done: false },
      ],
      invalidates: () => [MyTasks],
    }),
    toggle: action({
      ...toggleTask,
      optimistic: ({ data, input }) =>
        data.map((task) => (task.id === input.id ? { ...task, done: input.done } : task)),
      invalidates: ({ input }) => [MyTasks, Route.query(TaskById, { id: input.id })],
    }),
    remove: action({
      ...removeTask,
      optimistic: ({ data, input }) => data.filter((task) => task.id !== input.id),
      invalidates: () => [MyTasks],
    }),
  }),
  head: () => ({ title: "Your tasks" }),
  view: (page, ui): Page.TemplateRoot<RouterStatus> => {
    const open = page.data.filter((task) => !task.done).length
    const intents = { toggle: page.intent("toggle"), remove: page.intent("remove") }
    return ui.el(
      "section",
      { class: "card" },
      ui.el("h1", focusHere, "Your tasks"),
      ui.el("p", { class: "muted" }, open === 1 ? "1 open task" : open + " open tasks"),
      ui.el(
        "form",
        { method: "post", class: "add" },
        NewTaskFields(ui, {}),
        ui.el("button", { ...page.intent("create"), ref: Form.resetOnSuccess() }, "Add task"),
      ),
      ListFeedback(ui, {}),
      page.data.length === 0
        ? ui.el("p", { class: "empty" }, "Nothing to do. Add a task above.")
        : ui.el(
            "ul",
            { class: "tasks" },
            ...page.data.map((task) =>
              row(ui, intents, task.id === pendingId ? page.href(list) : page.href(detail, { id: task.id }), task),
            ),
          ),
    )
  },
})

// ---------------------------------------------------------------- One task

const EditFields = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }, _: { readonly task: Task }) => ({ action: status.action(detail, "edit") }),
  },
  ({ task }, __, ui, { action }) => {
    const notes = Form.field(action, { name: "notes", id: "edit-notes" })
    return ui.el(
      "div",
      { class: "fields" },
      input(ui, "Title", Form.field(action, { name: "title", id: "edit-title" }), { value: task.title }),
      labelled(ui, "Notes", notes, ui.el("textarea", { ...notes.control, rows: 4, value: task.notes })),
      input(ui, "Due", Form.field(action, { name: "due", id: "edit-due" }), { type: "date", value: task.due }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Saving…", "Saved")),
    )
  },
)

export const detail = Page.define({
  path: "/tasks/:id",
  params: { id: TaskId },
  query: ({ params }: QueryContext<{ readonly id: string }>) => Route.query(TaskById, params),
  errorStatus: (error) => (error instanceof TaskNotFound ? 404 : undefined),
  actions: { edit: editTask, remove: removeTask },
  head: (page) => ({ title: page.data.title }),
  screens: {
    error: ({ error }, ui) =>
      ui.el(
        "section",
        { class: "card" },
        ui.el(
          "h1",
          focusHere,
          error._tag === "LoadFailed" && error.error instanceof TaskNotFound
            ? "Task not found"
            : "This task could not be opened",
        ),
        ui.el("a", { href: "/tasks" }, "Back to your tasks"),
      ),
  },
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el(
      "section",
      { class: "card" },
      ui.el("a", { href: page.href(list), class: "back" }, "← All tasks"),
      ui.el("h1", focusHere, page.data.title),
      ui.el(
        "form",
        { method: "post", class: "stack" },
        EditFields(ui, { task: page.data }),
        ui.el("button", page.intent("edit"), "Save"),
      ),
      ui.el(
        "form",
        { method: "post", class: "danger" },
        ui.el("input", { type: "hidden", name: "id", value: page.data.id }),
        ui.el("button", { ...page.intent("remove"), class: "quiet" }, "Delete this task"),
      ),
    ),
})

// ---------------------------------------------------------------- Layout and app

export const workspace = App.layout({
  path: "/tasks",
  guard: () => requireViewer,
  load: () =>
    Effect.map(
      signedIn,
      Option.getOrElse(() => ""),
    ),
  ssr: true,
  dataSchema: Schema.String,
  actions: { signOut },
  pages: [list, detail],
  view: (page, ui) =>
    ui.el(
      "div",
      { class: "workspace" },
      ui.el(
        "header",
        { class: "bar" },
        ui.el("a", { href: "/tasks", class: "brand" }, "Tasks"),
        ui.el(
          "form",
          { method: "post", class: "account" },
          ui.el("span", {}, "Signed in as " + page.data),
          ui.el("button", { ...page.intent("signOut"), class: "quiet" }, "Sign out"),
        ),
      ),
      ui.outlet(),
    ),
})

const home = Page.define({
  path: "/",
  guard: () => Route.redirect("/tasks"),
  view: (_, ui) => ui.el("p", {}, "Opening your tasks…"),
})

export const app = App.define({ pages: [home, login, workspace] })
