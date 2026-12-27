# Optimistic actions that save on the server

The `actions` option of a page takes either an object of `FormAction` contracts or a callback `({ action }) => ({ ... })`.

- **Contracts object:** each intent posts to the server. `ServerActions.forPage` binds the handlers. Use it unless you need the browser to change the screen first.
- **Callback:** each `action({ ... })` runs in the browser. Its `optimistic` function returns the data to show at once. Its `run` decides what happens. Spread a `FormAction` contract to make `run` post the form to the server.

A `run` you write yourself stays in the browser. Its change disappears on reload, and a native POST of that intent finds no server handler. `ServerActions.forPage` only sees contracts declared directly in `actions`, so bind the spread contract with `ServerActions.bind`.

```ts
// src/app.ts
import { Effect, Match, Schema } from "effect"
import { FormAction, Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Fields = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "edit-title" }),
      submit: Button.local({ id: "save-title", type: "submit" }),
    }),
  },
  (intent: { name: "intent"; value: "rename" }, _, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "div",
      {},
      field.render({}, () => Input.Root(ui, field, { attrs: { name: "title", "aria-label": "Title" } })),
      submit.render({}, () => Button.Root(ui, submit, { attrs: intent }, "Rename")),
    )
  },
)

export const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })) }),
  success: Schema.String,
  error: Schema.String,
})
export const Project = Query.define("app/Project", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, title: Schema.String }),
  fetch: ({ id }) => Effect.succeed({ id, title: "Atlas" }),
})
export const editor = Page.define({
  path: "/projects/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Project, params),
  actions: ({ action }) => ({
    rename: action({
      ...rename,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      invalidates: ({ params }) => [Route.query(Project, { id: params.id })],
    }),
  }),
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data.title }),
      Failed: () => ({}),
    }),
  view: (page, ui) =>
    ui.el("form", { method: "post" }, ui.el("h1", {}, page.data.title), Fields(ui, page.intent("rename"))),
})
export const app = App.define({ pages: [editor] })
```

```ts
// src/editor.actions.server.ts
import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { editor, rename } from "./app"

export default [
  ServerActions.bind(editor, "rename", rename, ({ params, input }) => Effect.succeed(params.id + ": " + input.title), {
    fields: ["title"],
  }),
]
```

- The optimistic data is drawn over the screen and never written to the store. A refused write withdraws only its own change.
- Omit `invalidates` to revalidate the screen and all the queries it reads, including nested `.get()` calls. Name a query, a query with arguments, a tag or a key for targeted invalidation of the changed input and its dependents. `invalidates: () => []` skips additional invalidation. Optimistic changes always reconcile their own key.
- `fields` lists the inputs a native form the action did not save may be given back: in the status of the page drawn again, in the payload the browser hydrates with, and on the bare 422 form page. Leave secrets out.
- Declare `query` before `actions` and `head` so `optimistic` and the `Ready` branch of `head` infer `data` from the query.

## Run an action without a form

A `FormAction.define` contract can post by itself with `run`, from an event handler or a service. It gives the decoded `success`, or fails with the declared `error` or a `FormRequestError`. Each call is a request of its own, so several can run at once. It ends with the fiber that runs it, so fork it in the scope of a service when a navigation must not stop it.

```ts
// src/rename-later.ts
import { Effect } from "effect"
import { rename } from "./app"

export const renameLater = (page: URL, title: string) =>
  Effect.suspend(() => {
    const formData = new FormData()
    formData.set("title", title)
    return rename.run({ url: page, intent: "rename", formData })
  })
```

`url` is the address of the page that declares the action, and `intent` its name there. The router does not see this run: no status, no optimistic data, no redirect, and nothing is read again. Call `invalidate` on the queries it changed. The request stops if the document is closed.

## Show the action's progress

```ts
// src/feedback.ts
import { Match } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { editor } from "./app"

export const Feedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(editor, "rename") }),
  },
  (_, __, ui, { action }) =>
    ui.el(
      "p",
      { role: "status" },
      Match.valueTags(action, {
        Idle: () => "",
        Pending: () => "Saving…",
        Succeeded: ({ result }) => "Saved " + result,
        Invalid: ({ issues }) => issues.map((issue) => issue.message).join(" "),
        Refused: ({ error }) => error,
        Failed: ({ message }) => message,
      }),
    ),
)
```

An action that did not save is `Invalid` (the input schema refused its fields: `issues`, each with its `path` and `message`), `Refused` (the action failed with its declared `error`, typed by the contract) or `Failed` (the request did not come back, a guard refused it, or a defect: only a `message`). `Form.field(action, { name, id })` gives an input `aria-invalid` and `aria-describedby` from an `Invalid` status. Without JavaScript, the server draws the page the form was posted from again, in the app's shell, with a 422 (for a refusal, the `httpApiStatus` annotation of the action's `error`, else 422) and the same status, so the same component shows the issues, and keeps showing them once the page hydrates; `input` holds only the fields listed in `fields`. Only when the page cannot be drawn on the server does it answer with a bare form page that echoes the inputs listed in `fields`.

Render `Feedback` alongside the form in the initial HTML. If either appears only in a late `ui.stream` patch, a browser without JavaScript cannot display it. Use the page's `query` or SSR `load` for required data.

The submit button also carries `aria-busy="true"` and `data-router-action="pending"` while its run is pending, and `data-router-action="failed"` after a failure.
