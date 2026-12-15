// @vitest-environment happy-dom
import { Deferred, Effect, Fiber } from "effect"
import { expect, it, onTestFinished } from "vitest"
import * as Navigation from "../../src/navigation"
import { App, Form, Page, start } from "../../src/web"

const Editor = Page.component({ state: () => "draft" }, (_, __, { el, state }) =>
  el(
    "form",
    { on: { reset: () => state.set("") } },
    el("textarea", { name: "body", value: state.value }),
    el("output", {}, state.value),
    el("input", { name: "reset", value: "initial" }),
    el("button", { name: "intent", value: "save" }, "Keep editing"),
    el("input", { name: "intent", type: "submit", value: "save", ref: Form.resetOnSuccess() }),
  ),
)

async function mount() {
  const gate = Effect.runSync(Deferred.make<void>())
  const editor = Page.define({
    path: "/",
    actions: ({ action }) => ({
      save: action({
        run: ({ input }) => Effect.when(Deferred.await(gate), Effect.succeed(input.wait === "yes")),
        invalidates: () => [],
      }),
    }),
    view: (_, ui) => Editor(ui, {}),
  })
  const root = document.createElement("main")
  document.body.append(root)
  const app = await start(App.define({ pages: [editor] }), {
    root,
    navigation: Navigation.layerMemory("https://example.test/"),
  })
  onTestFinished(async () => {
    await app.dispose()
    root.remove()
  })
  await Effect.runPromise(app.router.firstScreen)
  const submit = (source: Element, wait = "no") => {
    const form = new FormData()
    form.set("intent", "save")
    form.set("wait", wait)
    return app.router.submit("/", form, source)
  }
  return {
    root,
    submit,
    gate,
    actionState: app.actionState,
    keep: root.querySelector("button")!,
    clear: root.querySelector<HTMLInputElement>('input[type="submit"]')!,
    field: root.querySelector("input")!,
  }
}

it("preserves the form by default and lets one submitter request a reset, including local state", async () => {
  const { root, submit, keep, clear, field } = await mount()
  field.value = "edited"
  await Effect.runPromise(submit(keep))
  expect(field.value).toBe("edited")
  expect(root.querySelector("output")?.textContent).toBe("draft")
  await Effect.runPromise(submit(clear))
  expect(field.value).toBe("initial")
  await expect.poll(() => root.querySelector("output")?.textContent).toBe("")
  expect(root.querySelector("textarea")?.value).toBe("")
})

it("preserves changes handled by the field itself while its submitter is pending", async () => {
  const { submit, clear, field, gate } = await mount()
  const sent = Effect.runFork(submit(clear, "yes"))
  await expect.poll(() => clear.getAttribute("aria-busy")).toBe("true")
  field.value = "a later edit"
  field.addEventListener("change", (event) => event.stopPropagation(), { once: true })
  field.dispatchEvent(new Event("change", { bubbles: true }))
  await Effect.runPromise(Deferred.succeed(gate, undefined))
  await Effect.runPromise(Fiber.join(sent))
  expect(field.value).toBe("a later edit")
})

it("does not reset again when interrupting a later submission reveals the previous success", async () => {
  const { submit, clear, field, actionState } = await mount()
  await Effect.runPromise(submit(clear))
  const saved = actionState(clear)
  expect(saved?.status).toBe("done")
  field.value = "next draft"
  const sent = Effect.runFork(submit(clear, "yes"))
  await expect.poll(() => clear.getAttribute("aria-busy")).toBe("true")
  await Effect.runPromise(Fiber.interrupt(sent))
  expect(actionState(clear)).toBe(saved)
  expect(field.value).toBe("next draft")
})

it("only resets the form that still owns the button from the start of that submission", async () => {
  const { submit, clear, field, gate } = await mount()
  const other = document.createElement("form")
  const title = document.createElement("input")
  other.append(title)
  document.body.append(other)
  onTestFinished(() => other.remove())
  field.value = "first draft"
  title.value = "second draft"
  const sent = Effect.runFork(submit(clear, "yes"))
  await expect.poll(() => clear.getAttribute("aria-busy")).toBe("true")
  other.append(clear)
  await Effect.runPromise(Deferred.succeed(gate, undefined))
  await Effect.runPromise(Fiber.join(sent))
  expect([field.value, title.value]).toEqual(["first draft", "second draft"])
  await Effect.runPromise(submit(clear))
  expect([field.value, title.value]).toEqual(["first draft", ""])
})
