// A native form the action did not save answers with the page it was posted from,
// drawn again in the app's own shell with what became of it: the fields refused, or the
// action's own refusal. Without a shell it answers with the bare form page.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction } from "../../src"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Form, Page, RouterStatus } from "../../src/web"

class Taken extends Schema.TaggedError<Taken>()("Taken", { title: Schema.String }) {
  override get message() {
    return this.title + " is taken"
  }
}

const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.String.check(Schema.isMinLength(3)) }),
  success: Schema.String,
  error: Taken,
})

const editor = Page.define({
  path: "/books",
  actions: { rename },
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el(
      "form",
      { method: "post" },
      ui.el("h1", {}, "Rename the book"),
      Feedback(ui, {}),
      ui.el("button", page.intent("rename"), "Save"),
    ),
})

const Feedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(editor, "rename") }),
  },
  (_, __, ui, { action }) => {
    const title = Form.field(action, { name: "title", id: "title" })
    const sent = action._tag === "Idle" ? "" : (action.input["title"] ?? "")
    return ui.el(
      "div",
      {},
      ui.el("input", { ...title.control, value: sent }),
      ui.el("p", { id: title.messageId }, title.issues.map((issue) => issue.message).join(" ")),
      ui.el("p", { role: "alert" }, action._tag === "Refused" ? action.error.message : ""),
    )
  },
)

const app = App.define({ pages: [editor] })
const origin = "https://books.test"
const shell = async () =>
  '<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
const post = (title: string) =>
  new Request(origin + "/books", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ intent: "rename", title }),
  })
// `fields` lists what the page may be given back of what was sent: drawn, or shipped.
const entry = createServerEntry(app, {
  actions: [
    ServerActions.bind(
      editor,
      "rename",
      ({ input }) =>
        input.title === "Atlas" ? Effect.fail(new Taken({ title: input.title })) : Effect.succeed(input.title),
      { fields: ["title"] },
    ),
  ],
})

it("draws the page again in its shell with the fields the input schema refused", async () => {
  const response = await entry.handleRequest(post("ab"), shell)
  expect(response?.status).toBe(422)
  expect(response?.headers.get("cache-control")).toBe("private, no-store")
  const html = await response!.text()
  // The app's own page, layout and styles, not a generic one.
  expect(html).toContain('<link rel="stylesheet" href="/app.css">')
  expect(html).toContain("Rename the book")
  expect(html).not.toContain("Check the form")
  expect(html).toMatch(/<input[^>]*aria-invalid="true"/)
  expect(html).toMatch(/<input[^>]*aria-describedby="title-issues"/)
  expect(html).toMatch(/<input[^>]*value="ab"/)
  expect(html).toMatch(/<p id="title-issues">[^<]*3[^<]*<\/p>/)
})

it("draws the page again with the action's own refusal", async () => {
  const response = await entry.handleRequest(post("Atlas"), shell)
  expect(response?.status).toBe(422)
  const html = await response!.text()
  expect(html).toContain('<p role="alert">Atlas is taken</p>')
  expect(html).toMatch(/<input[^>]*value="Atlas"/)
  expect(html).not.toContain("aria-invalid")
})

it("answers with the form page when there is no shell to draw the page in", async () => {
  const response = await entry.handleRequest(post("ab"))
  expect(response?.status).toBe(422)
  expect(await response!.text()).toContain("Check the form")
  const refused = await entry.handleRequest(post("Atlas"))
  expect(await refused!.text()).toContain("Atlas is taken")
})

// A component that follows the form by its contract (`status.form`) sees the same status
// on the page drawn again, without naming the page that declares the form.
const ByContract = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.form(rename) }),
  },
  (_props: {}, _services, ui, { action }) => {
    const title = Form.field(action, { name: "title", id: "title" })
    return ui.el(
      "div",
      {},
      ui.el("input", title.control),
      ui.el("p", { role: "alert" }, action._tag === "Refused" ? action.error.message : ""),
    )
  },
)
const shelf = Page.define({
  path: "/books",
  actions: { rename },
  view: (page, ui) =>
    ui.el("form", { method: "post" }, ByContract(ui, {}), ui.el("button", page.intent("rename"), "Save")),
})
const byContract = createServerEntry(App.define({ pages: [shelf] }), {
  actions: [
    ServerActions.bind(shelf, "rename", ({ input }) =>
      input.title === "Atlas" ? Effect.fail(new Taken({ title: input.title })) : Effect.succeed(input.title),
    ),
  ],
})

it("gives a component that follows the form by its contract the refused status", async () => {
  const invalid = await byContract.handleRequest(post("ab"), shell)
  expect(invalid?.status).toBe(422)
  expect(await invalid!.text()).toMatch(/<input[^>]*aria-invalid="true"/)
  const refused = await byContract.handleRequest(post("Atlas"), shell)
  expect(await refused!.text()).toContain('<p role="alert">Atlas is taken</p>')
})
