import { Effect, Match, Option, Schema, Predicate } from "effect"
import { Route, type ActionStatus, type QueryContext } from "@adeptus/core"
import { App, Form, Page, RouterStatus } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input, Textarea } from "@adeptus/ui/input"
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
type Intent = { readonly name: string; readonly value: string }
type InputControl = ReturnType<typeof Input.local>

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

/** A labelled native input: it submits under its name with or without JavaScript. */
const input = (ui: Page.TemplateUI, label: string, field: Field, control: InputControl, attributes: InputAttributes) =>
  labelled(
    ui,
    label,
    field,
    control.render({ defaultValue: attributes.value }, () =>
      Input.Root(ui, control, { attrs: { ...field.control, ...attributes } }),
    ),
  )

/** A component drawing one form's submit button, named by one of its page's intents.
 * A native button: the form submits through it with or without JavaScript. */
const submitButton = (id: string, label: string, attributes: { readonly class?: string } = {}) =>
  Page.component(
    { state: () => ({ submit: Button.local({ id, type: "submit" }) }) },
    ({ intent, reset }: { readonly intent: Intent; readonly reset?: boolean }, _, ui) => {
      const { submit } = ui.state.value
      return submit.render({}, () =>
        Button.Root(
          ui,
          submit,
          { attrs: { ...intent, ...attributes, ref: reset ? Form.resetOnSuccess() : undefined } },
          label,
        ),
      )
    },
  )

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
    state: () => ({ name: Input.local({ id: "sign-in-name" }), password: Input.local({ id: "sign-in-password" }) }),
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(login, "signIn") }),
  },
  (_: {}, __, ui, { action }) => {
    const { name, password } = ui.state.value
    return ui.el(
      "div",
      { class: "fields" },
      input(ui, "User name", Form.field(action, { name: "name", id: "sign-in-name" }), name, {
        autocomplete: "username",
      }),
      input(ui, "Password", Form.field(action, { name: "password", id: "sign-in-password" }), password, {
        type: "password",
        autocomplete: "current-password",
      }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Signing in…", "")),
    )
  },
)

const SignInButton = submitButton("sign-in", "Sign in")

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
        SignInButton(ui, { intent: page.intent("signIn") }),
      ),
    ),
})

// ---------------------------------------------------------------- Task list

const NewTaskFields = Page.component(
  {
    state: () => ({ title: Input.local({ id: "new-title" }), due: Input.local({ id: "new-due" }) }),
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(list, "create") }),
  },
  (_: {}, __, ui, { action }) => {
    const { title, due } = ui.state.value
    return ui.el(
      "div",
      { class: "fields" },
      input(ui, "New task", Form.field(action, { name: "title", id: "new-title" }), title, {}),
      input(ui, "Due", Form.field(action, { name: "due", id: "new-due" }), due, { type: "date" }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Adding…", "")),
    )
  },
)

const AddTaskButton = submitButton("add-task", "Add task")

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
  readonly toggle: Intent
  readonly remove: Intent
}

/** A task drawn before the server has given it an id. */
const pendingId = "pending"

interface TaskRowProps {
  readonly intents: RowIntents
  readonly href: string
  readonly task: Task
}

/** One task. A task still being created has no address and nothing to press yet. Each
 * row is keyed by its task, so its buttons stay with it. */
const TaskRow = Page.component(
  {
    state: ({ task }: TaskRowProps) => ({
      toggle: Button.local({ id: "toggle-" + task.id, type: "submit" }),
      remove: Button.local({ id: "remove-" + task.id, type: "submit" }),
    }),
  },
  ({ intents, href, task }, _, ui) => {
    const { toggle, remove } = ui.state.value
    const pending = task.id === pendingId
    return ui.el(
      "li",
      { class: task.done ? "task done" : "task", "aria-busy": pending ? "true" : undefined },
      ui.el(
        "form",
        { method: "post" },
        ui.el("input", { type: "hidden", name: "id", value: task.id }),
        ui.el("input", { type: "hidden", name: "done", value: task.done ? "false" : "true" }),
        toggle.render({ disabled: pending }, () =>
          Button.Root(
            ui,
            toggle,
            {
              attrs: {
                ...intents.toggle,
                id: "toggle-" + task.id,
                class: "check",
                "aria-label": (task.done ? "Reopen " : "Complete ") + task.title,
                "aria-pressed": task.done ? "true" : "false",
              },
            },
            task.done ? "✓" : "",
          ),
        ),
      ),
      pending ? ui.el("span", {}, task.title) : ui.el("a", { href }, task.title),
      ui.when(task.due !== "", () => ui.el("time", { datetime: task.due }, task.due)),
      ui.el(
        "form",
        { method: "post" },
        ui.el("input", { type: "hidden", name: "id", value: task.id }),
        remove.render({ disabled: pending }, () =>
          Button.Root(
            ui,
            remove,
            {
              attrs: {
                ...intents.remove,
                id: "remove-" + task.id,
                class: "quiet",
                "aria-label": "Delete " + task.title,
              },
            },
            "Delete",
          ),
        ),
      ),
    )
  },
)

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
        AddTaskButton(ui, { intent: page.intent("create"), reset: true }),
      ),
      ListFeedback(ui, {}),
      page.data.length === 0
        ? ui.el("p", { class: "empty" }, "Nothing to do. Add a task above.")
        : ui.el(
            "ul",
            { class: "tasks" },
            ...page.data.map((task) =>
              TaskRow(ui, {
                key: task.id,
                intents,
                href: task.id === pendingId ? page.href(list) : page.href(detail, { id: task.id }),
                task,
              }),
            ),
          ),
    )
  },
})

// ---------------------------------------------------------------- One task

const SaveButton = submitButton("save-task", "Save")
const DeleteTaskButton = submitButton("delete-task", "Delete this task", { class: "quiet" })
const SignOutButton = submitButton("sign-out", "Sign out", { class: "quiet" })

const EditFields = Page.component(
  {
    state: () => ({
      title: Input.local({ id: "edit-title" }),
      notes: Textarea.local({ id: "edit-notes" }),
      due: Input.local({ id: "edit-due" }),
    }),
    uses: { status: RouterStatus },
    follows: ({ status }, _: { readonly task: Task }) => ({ action: status.action(detail, "edit") }),
  },
  ({ task }: { readonly task: Task }, __, ui, { action }) => {
    const controls = ui.state.value
    const notes = Form.field(action, { name: "notes", id: "edit-notes" })
    return ui.el(
      "div",
      { class: "fields" },
      input(ui, "Title", Form.field(action, { name: "title", id: "edit-title" }), controls.title, {
        value: task.title,
      }),
      labelled(
        ui,
        "Notes",
        notes,
        controls.notes.render({ defaultValue: task.notes }, () =>
          Textarea.Root(ui, controls.notes, { attrs: { ...notes.control, rows: 4, value: task.notes } }),
        ),
      ),
      input(ui, "Due", Form.field(action, { name: "due", id: "edit-due" }), controls.due, {
        type: "date",
        value: task.due,
      }),
      ui.el("p", { class: "status", role: "status" }, said(action, "Saving…", "Saved")),
    )
  },
)

export const detail = Page.define({
  path: "/tasks/:id",
  params: { id: TaskId },
  query: ({ params }: QueryContext<{ readonly id: string }>) => Route.query(TaskById, params),
  actions: { edit: editTask, remove: removeTask },
  head: (page) => (page._tag === "Ready" ? { title: page.data.title } : {}),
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
        SaveButton(ui, { intent: page.intent("edit") }),
      ),
      ui.el(
        "form",
        { method: "post", class: "danger" },
        ui.el("input", { type: "hidden", name: "id", value: page.data.id }),
        DeleteTaskButton(ui, { intent: page.intent("remove") }),
      ),
    ),
})

// ---------------------------------------------------------------- Layout and app

export const workspace = App.layout({
  path: "/tasks",
  guard: () => requireViewer,
  load: {
    success: Schema.String,
    run: () =>
      Effect.map(
        signedIn,
        Option.getOrElse(() => ""),
      ),
  },
  ssr: true,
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
          SignOutButton(ui, { intent: page.intent("signOut") }),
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
