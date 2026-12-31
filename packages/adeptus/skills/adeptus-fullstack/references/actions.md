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

## Keep a sent message on the page while its data is read again

Choose by how long the change has to last:

- `optimistic` is for a change to the page's own data, such as a new title. It belongs to one page, and any newer read of that data replaces it, also while the form is still on its way.
- Keep a list of your own when a change has to outlast a read or a move to another page, as in a chat that follows its conversation live.

The list is a service in the `provides` of a layout. It posts each message with the contract's `run` and forks that in its own scope. The page draws the saved messages, then the list. The browser makes each message's id, so a message the query already has is left out and none shows twice.

```ts
// src/chat.ts
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { FormAction, Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Message = Schema.Struct({ id: Schema.String, text: Schema.String })
type Message = typeof Message.Type

export class Messages extends Query.Service<Messages>()("chat/Messages", {
  args: { room: Schema.String },
  success: Schema.Array(Message),
  error: Query.TransportError,
}) {}
export const queries = [Query.endpoint(Messages, { path: "/_data/messages" })]
export const send = FormAction.define({ input: Message, success: Schema.String, error: Schema.String })

interface Outgoing extends Message {
  readonly room: string
  readonly failed: boolean
}

class Outbox extends Context.Service<
  Outbox,
  {
    readonly all: SubscriptionRef.SubscriptionRef<ReadonlyArray<Outgoing>>
    readonly send: (room: string, page: URL, formData: FormData) => Effect.Effect<void>
  }
>()("chat/Outbox") {
  static readonly layer = Layer.effect(
    Outbox,
    Effect.gen(function* () {
      const all = yield* SubscriptionRef.make<ReadonlyArray<Outgoing>>([])
      const scope = yield* Effect.scope
      const context = yield* Effect.context<Effect.Services<ReturnType<typeof Messages.get>>>()

      const post = ({ id, room }: Outgoing, url: URL, formData: FormData) =>
        send.run({ url, intent: "send", formData }).pipe(
          Effect.matchEffect({
            onFailure: () =>
              SubscriptionRef.update(all, (now) => now.map((one) => (one.id === id ? { ...one, failed: true } : one))),
            // Saved: it goes once the query has it. If that read fails, it stays.
            onSuccess: () =>
              Messages.invalidate({ room }).pipe(
                Effect.andThen(Messages.get({ room })),
                Effect.andThen(SubscriptionRef.update(all, (now) => now.filter((one) => one.id !== id))),
                Effect.ignore,
              ),
          }),
          Effect.provideContext(context),
        )

      return {
        all,
        send: (room, page, formData) =>
          Effect.suspend(() => {
            const message = { id: crypto.randomUUID(), room, text: String(formData.get("text")), failed: false }
            formData.set("id", message.id)
            return SubscriptionRef.update(all, (now) => [...now, message]).pipe(
              // In the service's scope: leaving the page does not stop it.
              Effect.andThen(Effect.forkIn(post(message, page, formData), scope)),
              Effect.asVoid,
            )
          }),
      }
    }),
  )
}

const Conversation = Page.component(
  { uses: { outbox: Outbox }, follows: ({ outbox }) => ({ outgoing: outbox.all }) },
  ({ room, saved }: { room: string; saved: ReadonlyArray<Message> }, _, ui, { outgoing }) => {
    const has = new Set(saved.map(({ id }) => id))
    return ui.el(
      "ol",
      {},
      ...saved.map(({ id, text }) => ui.el("li", { key: id }, text)),
      ...outgoing
        .filter((one) => one.room === room && !has.has(one.id))
        .map(({ id, text, failed }) => ui.el("li", { key: id }, text, failed ? " (not sent)" : " (sending)")),
    )
  },
)

const Composer = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "message-text" }),
      submit: Button.local({ id: "message-send", type: "submit" }),
    }),
    uses: { outbox: Outbox },
  },
  ({ room, url }: { room: string; url: URL }, { outbox }, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "form",
      {
        on: {
          submit: (event) => {
            event.preventDefault()
            if (!(event.currentTarget instanceof HTMLFormElement)) return
            const formData = new FormData(event.currentTarget)
            event.currentTarget.reset()
            return outbox.send(room, url, formData)
          },
        },
      },
      field.render({}, () =>
        Input.Root(ui, field, { attrs: { name: "text", required: true, "aria-label": "Message" } }),
      ),
      submit.render({}, () => Button.Root(ui, submit, {}, "Send")),
    )
  },
)

export const room = Page.define({
  path: "/rooms/:room",
  params: { room: Schema.String },
  query: ({ params }) => Route.query(Messages, params),
  actions: { send },
  view: (page, ui) =>
    ui.el(
      "main",
      {},
      Conversation(ui, { room: page.params.room, saved: page.data }),
      Composer(ui, { room: page.params.room, url: page.url }),
    ),
})
export const chat = App.layout({
  path: "/",
  provides: Outbox.layer,
  pages: [room],
  view: (_, ui) => ui.outlet(),
})
```

Bind `send` on the server as above, and save each message under the id it came with. The list lives as long as the layout, so a reload or a closed tab loses what is still on its way. Add a retry for the messages marked as failed: with the same id, the server can tell a repeat from a new message.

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
