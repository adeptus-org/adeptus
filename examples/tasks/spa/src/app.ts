import { Context, Effect, Layer, Option, Schema, Predicate } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Query, Route, type ActionStatus } from "@adeptus/core"
import { App, Form, Page, RouterStatus } from "@adeptus/core/web"
import { createTask, removeTask, Task, TasksUnavailable, toggleTask } from "../../src/tasks"

// The same task list as a single-page app: no server, the tasks kept in this browser's
// localStorage. Its actions run in the browser (`run`), so a reload keeps what they wrote.

const Saved = Schema.Struct({ next: Schema.Int, tasks: Schema.Array(Task) })
type Saved = typeof Saved.Type
const empty: Saved = { next: 1, tasks: [] }

/** The tasks of this browser, read and written whole under one key. */
export class Journal extends Context.Service<
  Journal,
  {
    readonly read: Effect.Effect<Saved, TasksUnavailable>
    readonly change: (f: (saved: Saved) => Saved) => Effect.Effect<Saved, TasksUnavailable>
  }
>()("tasks-spa/Journal") {
  static readonly layer = Layer.effect(
    Journal,
    Effect.map(KeyValueStore.KeyValueStore, (kv) => {
      const store = KeyValueStore.toSchemaStore(kv, Saved)
      const unavailable = () => new TasksUnavailable()
      const read = store.get("tasks").pipe(Effect.map(Option.getOrElse(() => empty)), Effect.mapError(unavailable))
      return Journal.of({
        read,
        change: (f) =>
          Effect.flatMap(read, (saved) => {
            const next = f(saved)
            return Effect.as(Effect.mapError(store.set("tasks", next), unavailable), next)
          }),
      })
    }),
  )
}

export class LocalTasks extends Query.Service<LocalTasks>()("tasks-spa/LocalTasks", {
  success: Schema.Array(Task),
  error: TasksUnavailable,
}) {
  static readonly layer = this.toLayer(
    Effect.map(Journal, (journal) => () => Effect.map(journal.read, (saved) => saved.tasks)),
  )
}

/** The journal over a key-value store, and the query that reads it. */
export const tasksIn = (storage: Layer.Layer<KeyValueStore.KeyValueStore>) =>
  LocalTasks.layer.pipe(Layer.provideMerge(Journal.layer), Layer.provide(storage))

/** The browser keeps them in localStorage. */
export const client = { provide: tasksIn(KeyValueStore.layerStorage(() => localStorage)) }

const withJournal = <A>(f: (saved: Saved) => readonly [A, Saved]) =>
  Effect.flatMap(Journal, (journal) =>
    Effect.gen(function* () {
      const saved = yield* journal.read
      const [result, next] = f(saved)
      yield* journal.change(() => next)
      return result
    }),
  )

// Refused fields say why next to themselves; the status line says what else went wrong.
const status = (action: ActionStatus<unknown>) =>
  action._tag === "Failed"
    ? action.message
    : action._tag === "Refused" && Predicate.hasProperty(action.error, "message")
      ? String(action.error.message)
      : ""

/** A labelled input with the issues the last submission found in it. */
const field = (ui: Page.TemplateUI, label: string, type: string, shown: ReturnType<typeof Form.field>) =>
  ui.el(
    "div",
    { class: "field" },
    ui.el("label", { for: shown.control.id }, label),
    ui.el("input", { ...shown.control, type }),
    ui.when(shown.invalid, () =>
      ui.el("span", { id: shown.messageId, class: "issue" }, shown.issues.map((issue) => issue.message).join(" ")),
    ),
  )

const NewTaskFields = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(home, "create") }),
  },
  (_, __, ui, { action }) =>
    ui.el(
      "div",
      { class: "fields" },
      field(ui, "New task", "text", Form.field(action, { name: "title", id: "new-title" })),
      field(ui, "Due", "date", Form.field(action, { name: "due", id: "new-due" })),
      ui.el("p", { class: "status", role: "status" }, status(action)),
    ),
)

export const home = Page.define({
  path: "/",
  query: () => Route.query(LocalTasks, {}),
  actions: ({ action }) => ({
    create: action({
      input: createTask.input,
      optimistic: ({ data, input }) => [
        ...data,
        { id: "pending", title: input.title, notes: "", due: input.due, done: false },
      ],
      run: ({ input }) =>
        withJournal(({ next, tasks }) => {
          const task: Task = { id: String(next), title: input.title, notes: "", due: input.due, done: false }
          return [task, { next: next + 1, tasks: [...tasks, task] }]
        }),
      invalidates: () => [LocalTasks],
    }),
    toggle: action({
      input: toggleTask.input,
      optimistic: ({ data, input }) =>
        data.map((task) => (task.id === input.id ? { ...task, done: input.done } : task)),
      run: ({ input }) =>
        withJournal((saved) => [
          input.id,
          {
            ...saved,
            tasks: saved.tasks.map((task) => (task.id === input.id ? { ...task, done: input.done } : task)),
          },
        ]),
      invalidates: () => [LocalTasks],
    }),
    remove: action({
      input: removeTask.input,
      optimistic: ({ data, input }) => data.filter((task) => task.id !== input.id),
      run: ({ input }) =>
        withJournal((saved) => [input.id, { ...saved, tasks: saved.tasks.filter((task) => task.id !== input.id) }]),
      invalidates: () => [LocalTasks],
    }),
  }),
  head: () => ({ title: "Tasks in this browser" }),
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el(
      "section",
      { class: "card" },
      ui.el("h1", { tabindex: "-1", "data-router-focus": "" }, "Tasks in this browser"),
      ui.el("p", { class: "muted" }, "A single-page build: no server, kept in localStorage."),
      ui.el(
        "form",
        { method: "post", class: "add" },
        NewTaskFields(ui, {}),
        ui.el("button", { ...page.intent("create"), ref: Form.resetOnSuccess() }, "Add task"),
      ),
      page.data.length === 0
        ? ui.el("p", { class: "empty" }, "Nothing to do. Add a task above.")
        : ui.el(
            "ul",
            { class: "tasks" },
            ...page.data.map((task) =>
              ui.el(
                "li",
                { key: task.id, class: task.done ? "task done" : "task" },
                ui.el(
                  "form",
                  { method: "post" },
                  ui.el("input", { type: "hidden", name: "id", value: task.id }),
                  ui.el("input", { type: "hidden", name: "done", value: task.done ? "false" : "true" }),
                  ui.el(
                    "button",
                    {
                      ...page.intent("toggle"),
                      class: "check",
                      "aria-label": (task.done ? "Reopen " : "Complete ") + task.title,
                      "aria-pressed": task.done ? "true" : "false",
                    },
                    task.done ? "✓" : "",
                  ),
                ),
                ui.el("span", {}, task.title),
                ui.when(task.due !== "", () => ui.el("time", { datetime: task.due }, task.due)),
                ui.el(
                  "form",
                  { method: "post" },
                  ui.el("input", { type: "hidden", name: "id", value: task.id }),
                  ui.el(
                    "button",
                    { ...page.intent("remove"), class: "quiet", "aria-label": "Delete " + task.title },
                    "Delete",
                  ),
                ),
              ),
            ),
          ),
    ),
})

export const app = App.define({ pages: [home] })
