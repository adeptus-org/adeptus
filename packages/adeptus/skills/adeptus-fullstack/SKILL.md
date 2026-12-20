---
name: adeptus-fullstack
description: Use when an Adeptus app needs server-only code - database or API services, form actions that save data (FormAction, ServerActions), optimistic updates, query endpoints shared by SSR and the browser, streamed resources, HttpApiSchema.StreamSse, EventSource, server-sent events (SSE), or public runtime configuration. Explains where each piece of code runs.
---

# Add server work to an Adeptus app

If the task adds UI state, read [section 4 of the core skill](../adeptus-core/SKILL.md#4-draw-and-interact) first.

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces.

## Know where code runs

| Code                                                             | Runs in                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------- |
| `src/app.ts`: pages, `load`, `query`, `view`                     | The server for the first document, then the browser      |
| `run` of a callback action `action({ run })`                     | **The browser only**                                     |
| `src/**/*.actions.server.ts`, `src/app.server.ts`, `*.server.ts` | The server only. The client build refuses to import them |

Keep credentials, database clients and writes in server modules. Both `success` and `error` can reach the browser. A query provides these codecs automatically. For SSR with a plain Effect, declare `ssr: true` and `load: { run, success, error }` and cover every typed failure except redirects. Use `ssr: false` to defer even a query to the browser.

## Own exclusive resources across server reloads

Vite can replace the server entry after an edit. The first request to the new entry builds its `appLayer`. The old entry keeps its services and scoped fibers until its last response ends or disconnects. An open SSE stream can keep both entries alive indefinitely. Neither a Layer finalizer nor the exported `dispose` callback runs as a prerequisite for starting the new entry.

For example, run a single log writer in a separate process. Let it load the logs at startup and serialize appends. Give each entry a client in `appLayer` and send both reads and writes through that client. Closing the old client must leave the writer running for the new one. A semaphore created inside `appLayer` only coordinates callers in that entry.

## Show live server events on a page

[Serve HttpApiSchema.StreamSse and draw the stream](references/live-events.md) with a shared schema, EventSource and a page service. Export `routes` from `src/app.server.ts` as a native Effect HttpRouter Layer. Compose routes with `Layer.mergeAll` and declare `apiPrefixes` for custom paths. Read application and request services inside the endpoint handler. The guide shows both click-to-start and automatic start on page mount. Keep the generated entry. The GET can be cross-site and can reconnect. Start paid work in an authorized form action and check access on every read.

## Save a form

Use [the form feedback example](references/actions.md#show-the-actions-progress) to match action status. `Match.valueTags` covers every tag. For failures alone, use `Match.value(status).pipe(...)` with `Match.tag` for `Invalid`, `Refused` and `Failed`, then `Match.orElse` for the rest.

Keep the form and its feedback in the first server-rendered view. Use `query` or an SSR `load` for any data they require. Without JavaScript, a late `ui.stream` patch cannot replace `loading`, even if the server returned a 422 or 409 with the issues inside `ready`.

Use `Input` and `Button` from `@adeptus/ui` inside a native form. Set `type: "submit"` on the button handle and pass the typed `page.intent` through `attrs` so the same form submits with and without JavaScript. For a programmatic submit pass the button to `form.requestSubmit(button)`. Calling `requestSubmit()` alone omits its intent.

```ts
// src/app.ts
import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Fields = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "edit-name" }),
      submit: Button.local({ id: "save-name", type: "submit" }),
    }),
  },
  (intent: { name: "intent"; value: "rename" }, _, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "div",
      {},
      field.render({}, () => Input.Root(ui, field, { attrs: { name: "name", "aria-label": "Display name" } })),
      submit.render({}, () => Button.Root(ui, submit, { attrs: intent }, "Save")),
    )
  },
)

export const editor = Page.define({
  path: "/profile",
  actions: {
    rename: FormAction.define({
      input: Schema.Struct({ name: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a name" })) }),
      success: Schema.String,
      error: Schema.String,
    }),
  },
  view: (page, ui) => ui.el("form", { method: "post" }, Fields(ui, page.intent("rename"))),
})
export const app = App.define({ pages: [editor] })
```

`Schema.Trim` removes surrounding spaces while decoding, so `"Ada "` arrives as `"Ada"` and a blank name fails with the message. `Schema.Trimmed` only accepts values that are already trimmed, so it refuses `"Ada "` instead.

```ts
// src/profile.actions.server.ts
import { Context, Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { editor } from "./app"

export class Profiles extends Context.Service<
  Profiles,
  {
    readonly rename: (name: string) => Effect.Effect<string, string>
  }
>()("app/Profiles") {}

export default ServerActions.forPage(editor, {
  rename: ({ input }) => Effect.flatMap(Profiles, (profiles) => profiles.rename(input.name)),
})
```

```ts
// src/app.server.ts
import { Effect, Layer } from "effect"
import { Profiles } from "./profile.actions.server"

export const services = Layer.succeed(Profiles, { rename: (name) => Effect.succeed(name) })
```

- The plugin discovers `*.actions.server.ts` modules. `npm run typecheck` runs `adeptus sync` first and checks that `services` supplies what the handlers need.
- `services` can also be a function from `Request` to a Layer for request-scoped identity. Export `appLayer` from the same module for services built once per server entry (pools, clients); `services` is built over it for each request. Enforce authorization inside the handler, and with `authorizeQuery` for query endpoints.
- Actions set cookies and headers with `ResponseHeaders` from `@adeptus/core/server`; `signedCookieSession` keeps a signed session cookie.
- The form works without JavaScript: a native POST gets a 303; invalid input or a refusal gets its page drawn again with a 422 (a refusal: its error's `httpApiStatus`, else 422) and the `Invalid` or `Refused` status. With JavaScript the router submits it and revalidates.
- To move after a successful write, pass a third argument such as `{ rename: { redirect: result => app.href(detail, { id: result.id }) } }`. The destination must be same-origin.

## Show the change before the server answers

A callback action whose `run` you write yourself never reaches the server. Spread the `FormAction` contract into the action instead, so its `run` posts the form, and bind that contract with `ServerActions.bind`. Read [references/actions.md](references/actions.md) for the full example, invalidation and status components.

## Share a read between the server and the browser

Declare a `Query.Service` with schemas, expose it with `Query.endpoint` and supply `toLayer(endpoint.fetch)` in the browser. See [references/queries-and-streaming.md](references/queries-and-streaming.md) for endpoints, streamed `resources` and `PublicConfig`.

## Check

Run `npm run typecheck` and `npm run build`. Submit each form with JavaScript disabled and enabled. Test invalid input, a refused write and the redirect in Vitest with `Testing.server(app, { services, actions })` and `server.submit(path, intent, fields)` (see the adeptus-verify skill). Inspect the server HTML for private values.
