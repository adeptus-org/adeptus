// @vitest-environment happy-dom
// A native form the action did not save is drawn again by the server with its status,
// and the page's payload carries that status: the client takes it on hydration, so the
// page goes on showing it (no flash back to Idle) until another submission replaces it.
// Of what was sent, only the fields the binding lists in `fields` go back to the page.
import { Effect, Schema } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { FormAction } from "../../src"
import * as Navigation from "../../src/navigation"
import { createServerEntry, ServerActions } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { App, Form, Page, RouterStatus, start } from "../../src/web"
import { payloadText } from "../support/html"

class Locked extends Schema.TaggedError<Locked>()("Locked", { email: Schema.String }) {
  override get message() {
    return this.email + " is locked"
  }
}

const signIn = FormAction.define({
  input: Schema.Struct({
    email: Schema.String.check(Schema.isMinLength(3)),
    password: Schema.String.check(Schema.isMinLength(8)),
  }),
  success: Schema.String,
  error: Locked,
})

const account = Page.define({
  path: "/account",
  actions: { signIn },
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el(
      "form",
      { method: "post" },
      ByPage(ui, {}),
      ByContract(ui, {}),
      ui.el("button", page.intent("signIn"), "Sign in"),
    ),
})

const ByPage = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(account, "signIn") }),
  },
  (_, __, ui, { action }) => {
    const email = Form.field(action, { name: "email", id: "email" })
    return ui.el(
      "div",
      { id: "by-page", "data-status": action._tag },
      ui.el("input", {
        ...email.control,
        name: "email",
        value: action._tag === "Idle" ? "" : (action.input["email"] ?? ""),
      }),
      ui.el("input", {
        name: "password",
        type: "password",
        value: action._tag === "Idle" ? "" : (action.input["password"] ?? ""),
      }),
      ui.el("p", { id: email.messageId }, email.issues.map((issue) => issue.message).join(" ")),
      ui.el("p", { role: "alert" }, action._tag === "Refused" ? action.error.message : ""),
    )
  },
)

const ByContract = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.form(signIn) }),
  },
  (_props: {}, _services, ui, { action }) =>
    ui.el("p", { id: "by-contract", "data-status": action._tag }, action._tag === "Refused" ? action.error.email : ""),
)

const app = App.define({ pages: [account] })
const origin = "https://accounts.test"
const shell = async () =>
  '<!doctype html><html><head></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
const entry = createServerEntry(app, {
  actions: [
    ServerActions.bind(
      account,
      "signIn",
      ({ input }) =>
        input.email === "atlas@books.test"
          ? Effect.fail(new Locked({ email: input.email }))
          : Effect.succeed(input.email),
      { fields: ["email"] },
    ),
  ],
})
const post = (email: string, password: string) => {
  const request = new Request(origin + "/account", {
    method: "POST",
    body: new URLSearchParams({ intent: "signIn", email, password }),
  })
  // The DOM's Request drops a forbidden header given to its constructor.
  request.headers.set("origin", origin)
  return entry.handleRequest(request, shell)
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const hydrate = (html: string) => {
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
  return start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(origin + "/account") })
}
const statusOf = (id: string) => document.getElementById(id)?.getAttribute("data-status")

it("ships the fields the input schema refused, and only the echoed fields of what was sent", async () => {
  const response = await post("ab", "hunter2!")
  expect(response?.status).toBe(422)
  const html = await response!.text()
  expect(html).not.toContain("hunter2")
  const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html))
  expect(payload.action).toMatchObject({ intent: "signIn", input: { email: "ab" }, outcome: { _tag: "Invalid" } })
  expect(payload.action?.input).not.toHaveProperty("password")

  const running = await hydrate(html)
  try {
    expect(statusOf("by-page")).toBe("Invalid")
    expect(statusOf("by-contract")).toBe("Invalid")
    expect(document.querySelector("#by-page input[name=email]")?.getAttribute("aria-invalid")).toBe("true")
    expect(running.snapshot().actions["/account#signIn"]).toMatchObject({
      status: "error",
      input: { email: "ab" },
      error: { _tag: "InvalidActionInput" },
    })
    expect(document.documentElement.outerHTML).not.toContain("hunter2")

    // A later submission replaces it.
    vi.stubGlobal("fetch", async () =>
      Response.json(
        { _tag: "Success", value: "ada@books.test" },
        {
          headers: { "content-type": "application/vnd.adeptus.action+json" },
        },
      ),
    )
    await running.act(account, "signIn", "/account", { email: "ada@books.test", password: "long enough" })
    await expect.poll(() => statusOf("by-page")).toBe("Succeeded")
    expect(statusOf("by-contract")).toBe("Succeeded")
  } finally {
    await running.dispose()
  }
})

it("ships the action's own refusal encoded with its error schema, and decodes it on hydration", async () => {
  const response = await post("atlas@books.test", "correct horse")
  expect(response?.status).toBe(422)
  const html = await response!.text()
  expect(html).not.toContain("correct horse")
  const running = await hydrate(html)
  try {
    expect(statusOf("by-page")).toBe("Refused")
    expect(document.querySelector("#by-page [role=alert]")?.textContent).toBe("atlas@books.test is locked")
    expect(document.getElementById("by-contract")?.textContent).toBe("atlas@books.test")
    const run = running.snapshot().actions["/account#signIn"]
    expect(run?.error?._tag).toBe("ActionFailed")
    expect(run?.error?._tag === "ActionFailed" && run.error.error).toBeInstanceOf(Locked)
  } finally {
    await running.dispose()
  }
})
