// @vitest-environment happy-dom
import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import {
  Accordion,
  Checkbox,
  CheckboxGroup,
  DateInput,
  Field,
  type FieldHandle,
  Input,
  type InputHandle,
  readPartState,
  Select,
  Toast,
  Textarea,
  Button,
  Switch,
} from "../src/index"

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Parts", Route.tree([{ path: "/", route: home }])) {}

const mount = Effect.fnUntraced(function* (draw: (ui: Page.TemplateUI) => TemplateElement) {
  const app = WebRouter.define({
    router: Site,
    pages: { home: { views: { ready: Page.template(home, (_, ui) => draw(ui)) } } },
  })
  const root = document.createElement("main")
  document.body.append(root)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
  yield* Effect.acquireRelease(
    Effect.promise(() => start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })),
    (running) => Effect.promise(() => running.dispose()),
  )
  return root
})

it.live("focuses each typed segment of a date input in the browser", () =>
  Effect.gen(function* () {
    const date = yield* DateInput.make({ id: "focus-date", value: "2026-11-02" })
    const root = yield* mount((ui) =>
      date.render({}, () =>
        DateInput.Root(
          ui,
          date,
          { attrs: { "aria-label": "Date" } },
          ...readPartState(date, "root").segments.map((segment) =>
            DateInput.Segment(ui, date, { slotProps: { segment } }),
          ),
        ),
      ),
    )
    const typed = () => Array.from(root.querySelectorAll<HTMLElement>('[role="spinbutton"]'))
    yield* Effect.promise(() => expect.poll(() => typed().length).toBe(3))
    expect(typed().every((segment) => segment instanceof HTMLInputElement)).toBe(true)
    for (const segment of ["year", "month", "day"]) {
      date.instance.api.focus(segment)
      expect(document.activeElement).toBe(root.querySelector(`[data-type="${segment}"]`))
    }
  }),
)

it.live.each([
  [
    "its own control",
    (ui: Page.TemplateUI, field: FieldHandle) => Field.Control(ui, field, { attrs: { type: "email" } }),
  ],
  [
    "a control of this package inside it",
    (ui: Page.TemplateUI, _field: FieldHandle, input: InputHandle) =>
      input.render({}, () => Input.Root(ui, input, { attrs: { type: "email" } })),
  ],
] as const)("labels and describes %s, the input people type in", ([_name, control]) =>
  Effect.gen(function* () {
    const field = yield* Field.make({ id: "email-field" })
    const input = yield* Input.make({ id: "email" })
    const root = yield* mount((ui) =>
      field.render({}, () =>
        Field.Root(
          ui,
          field,
          {},
          Field.Label(ui, field, {}, "Email"),
          control(ui, field, input),
          Field.Description(ui, field, {}, "We never share it."),
        ),
      ),
    )
    const wiring = () => {
      const typed = root.querySelector("input")
      return {
        describedBy: typed?.getAttribute("aria-describedby"),
        labelledBy: typed?.getAttribute("aria-labelledby"),
        labelsIt: typed !== null && typed.id !== "" && root.querySelector("label")?.htmlFor === typed.id,
        described: root.querySelectorAll("[aria-describedby]").length,
      }
    }
    yield* Effect.promise(() =>
      expect.poll(wiring).toEqual({
        describedBy: "email-field-description",
        labelledBy: "email-field-label",
        labelsIt: true,
        described: 1,
      }),
    )
  }),
)

it.live("keeps the checkboxes of a component's group in step with its value", () =>
  Effect.gen(function* () {
    const Toppings = Page.component(
      {
        state: () => {
          const group = CheckboxGroup.local({ id: "toppings", name: "toppings" })
          const boxes = ["cheese", "ham"].map((value) => ({
            value,
            box: Checkbox.local({ id: `topping-${value}`, value, group }),
          }))
          return { chosen: ["cheese"], group, boxes }
        },
      },
      (_, __, ui) => {
        const { chosen, group, boxes } = ui.state.value
        return group.render(
          {
            value: chosen,
            onValueChange: (value) => ui.state.update((s) => ({ ...s, chosen: value })),
          },
          () =>
            CheckboxGroup.Group(
              ui,
              group,
              { attrs: { "aria-label": "Toppings" } },
              ...boxes.map(({ value, box }) =>
                box.render({}, () => Checkbox.Root(ui, box, { attrs: { "aria-label": value } })),
              ),
            ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("form", {}, Toppings(ui, {})))
    const checked = () =>
      Array.from(root.querySelectorAll('[role="checkbox"]'), (box) => box.getAttribute("aria-checked"))
    yield* Effect.promise(() => expect.poll(checked).toEqual(["true", "false"]))
    root.querySelector<HTMLElement>('[aria-label="ham"]')?.click()
    yield* Effect.promise(() => expect.poll(checked).toEqual(["true", "true"]))
    root.querySelector<HTMLElement>('[aria-label="cheese"]')?.click()
    yield* Effect.promise(() => expect.poll(checked).toEqual(["false", "true"]))
  }),
)

it.live("opens an accordion item from a trigger that takes the item's value from it", () =>
  Effect.gen(function* () {
    const Faq = Page.component(
      {
        state: () => ({ open: [] as ReadonlyArray<string>, faq: Accordion.local({ id: "faq" }) }),
      },
      (_, __, ui) => {
        const { open, faq } = ui.state.value
        return faq.render(
          {
            value: [...open],
            onValueChange: (value) => ui.state.update((s) => ({ ...s, open: value })),
          },
          () =>
            Accordion.Root(
              ui,
              faq,
              {},
              ...["shipping", "returns"].map((value) =>
                Accordion.Item(
                  ui,
                  faq,
                  { slotProps: { value } },
                  Accordion.Header(ui, faq, {}, Accordion.Trigger(ui, faq, {}, value)),
                  Accordion.Panel(ui, faq, {}, `About ${value}`),
                ),
              ),
            ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("section", {}, Faq(ui, {})))
    const expanded = () =>
      Array.from(root.querySelectorAll("button"), (trigger) => trigger.getAttribute("aria-expanded"))
    yield* Effect.promise(() => expect.poll(expanded).toEqual(["false", "false"]))
    root.querySelectorAll("button")[1]?.click()
    yield* Effect.promise(() => expect.poll(expanded).toEqual(["false", "true"]))
    expect(Array.from(root.querySelectorAll('[role="region"]'), (panel) => panel.textContent)).toEqual([
      "About returns",
    ])
  }),
)

it.live("runs a toast's progress bar, which takes the toast's id from it", () =>
  Effect.gen(function* () {
    const queue = yield* Toast.makeToaster()
    const toasts = yield* Toast.make({ id: "timed", toaster: queue.toaster })
    const Region = Page.component({ uses: {}, follows: () => ({ tick: toasts.tick }) }, (_props: {}, _s, ui) =>
      toasts.render({}, () =>
        Toast.Region(
          ui,
          toasts,
          {},
          Toast.List(
            ui,
            toasts,
            {},
            ...readPartState(toasts, "region").toasts.map(({ toast }) =>
              Toast.Root(
                ui,
                toasts,
                { slotProps: { id: toast.id } },
                Toast.Title(ui, toasts, {}, String(toast.title ?? "")),
                Toast.Progress(ui, toasts, { attrs: { class: "bar" } }),
              ),
            ),
          ),
        ),
      ),
    )
    const root = yield* mount((ui) => ui.el("section", {}, Region(ui, {})))
    yield* queue.show({ title: "Saved", duration: 5000 })
    const bar = () => root.querySelector('[data-slot="toast"] .bar')
    yield* Effect.promise(() => expect.poll(bar).not.toBeNull())
    expect(bar()?.getAttribute("aria-hidden")).toBe("true")
  }),
)

it.live("focuses a select's native label target without opening the list", () =>
  Effect.gen(function* () {
    const model = yield* Select.make({ id: "model" })
    const root = yield* mount((ui) =>
      model.render({}, () =>
        Select.Root(ui, model, {}, Select.Label(ui, model, {}, "Model"), Select.Trigger(ui, model)),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("button")).not.toBeNull())
    const label = root.querySelector("label")
    const trigger = root.querySelector("button")
    if (!label || !trigger) throw new Error("Missing select parts")
    expect(label.htmlFor).toBe(trigger.id)
    label.click()
    expect(document.activeElement).toBe(trigger)
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
  }),
)

it.live("names a select's trigger by the label of the field around it", () =>
  Effect.gen(function* () {
    const field = yield* Field.make({ id: "country-field" })
    const country = yield* Select.make({ id: "country" })
    const root = yield* mount((ui) =>
      field.render({}, () =>
        Field.Root(
          ui,
          field,
          {},
          Field.Label(ui, field, {}, "Country"),
          country.render({}, () =>
            Select.Trigger(ui, country, {}, Select.Value(ui, country, { placeholder: "Pick one" })),
          ),
        ),
      ),
    )
    const trigger = () => root.querySelector('[role="combobox"]')
    const label = root.querySelector("label")
    yield* Effect.promise(() => expect.poll(() => trigger()?.getAttribute("aria-labelledby")).toBe(label?.id))
  }),
)

it.live("inserts the matching field error on invalid submission and removes it after correction", () =>
  Effect.gen(function* () {
    const field = yield* Field.make({ id: "required-field" })
    const Name = Page.component({ uses: {}, follows: () => ({ tick: field.tick }) }, (_props: {}, _s, ui) =>
      field.render({}, () =>
        Field.Root(
          ui,
          field,
          {},
          Field.Label(ui, field, {}, "Name"),
          Field.Control(ui, field, { attrs: { required: true } }),
          Field.Error(ui, field, { slotProps: { match: "valueMissing" } }, "Please enter a name"),
        ),
      ),
    )
    const root = yield* mount((ui) => ui.el("form", {}, Name(ui, {})))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("input")).not.toBeNull())
    const control = root.querySelector("input")
    if (!control) throw new Error("Missing field control")
    const error = () => root.querySelector('[data-slot="field-error"]')
    expect(error()).toBeNull()
    expect(control.checkValidity()).toBe(false)
    yield* Effect.promise(() => expect.poll(() => error()?.textContent).toBe("Please enter a name"))
    expect(control.getAttribute("aria-invalid")).toBe("true")
    expect(control.getAttribute("aria-describedby")).toContain("required-field-error")
    control.value = "Ada"
    control.dispatchEvent(new Event("input", { bubbles: true }))
    control.dispatchEvent(new Event("change", { bubbles: true }))
    yield* Effect.promise(() => expect.poll(error).toBeNull())
    yield* Effect.promise(() =>
      expect.poll(() => control.getAttribute("aria-describedby") ?? "").not.toContain("required-field-error"),
    )
  }),
)

it.live("lets a submit switch send its form and keeps the checked its owner gives", () =>
  Effect.gen(function* () {
    const toggle = Switch.local({ id: "autosave", checked: false })
    const root = yield* mount((ui) =>
      ui.el(
        "form",
        { method: "post" },
        toggle.render({ checked: false }, () =>
          Switch.Root(
            ui,
            toggle,
            { attrs: { name: "intent", value: "save", type: "submit" } },
            Switch.Thumb(ui, toggle),
          ),
        ),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("button")).not.toBeNull())
    const form = root.querySelector("form")
    const button = root.querySelector("button")
    if (!form || !button) throw new Error("Missing switch")
    const submitted: Array<HTMLElement | null> = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      submitted.push(event.submitter)
    })
    button.click()
    expect(submitted.length === 1 && submitted[0] === button).toBe(true)
    expect(button.getAttribute("aria-checked")).toBe("false")
  }),
)

it.live("does not send the form of a read-only submit switch", () =>
  Effect.gen(function* () {
    const toggle = Switch.local({ id: "locked", checked: true })
    const root = yield* mount((ui) =>
      ui.el(
        "form",
        { method: "post" },
        toggle.render({ checked: true, readOnly: true }, () =>
          Switch.Root(ui, toggle, { attrs: { type: "submit" } }, Switch.Thumb(ui, toggle)),
        ),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("button")).not.toBeNull())
    let submitted = 0
    root.querySelector("form")?.addEventListener("submit", (event) => {
      event.preventDefault()
      submitted++
    })
    root.querySelector("button")?.click()
    expect(submitted).toBe(0)
  }),
)

it.live("submits the textarea shortcut with the default button's intent and respects disabled buttons", () =>
  Effect.gen(function* () {
    const editor = Textarea.local({ id: "draft", submitShortcut: "mod+enter" })
    const send = Button.local({ id: "send", type: "submit" })
    const root = yield* mount((ui) =>
      ui.el(
        "form",
        { method: "post" },
        editor.render({}, () => Textarea.Root(ui, editor, { attrs: { name: "body" } })),
        send.render({}, () => Button.Root(ui, send, { attrs: { name: "intent", value: "send" } }, "Send")),
        ui.el("button", { type: "submit", name: "intent", value: "discard" }, "Discard"),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("textarea")).not.toBeNull())
    const form = root.querySelector("form")
    const textarea = root.querySelector("textarea")
    const button = root.querySelector("button")
    if (!form || !textarea || !button) throw new Error("Missing editor")
    const submitted: Array<HTMLElement | null> = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      submitted.push(event.submitter)
    })
    const press = (shiftKey = false) =>
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Enter",
          metaKey: true,
          ctrlKey: true,
          shiftKey,
        }),
      )
    press(true)
    expect(submitted).toHaveLength(0)
    press()
    expect(submitted[0] === button).toBe(true)
    button.disabled = true
    press()
    expect(submitted).toHaveLength(1)
  }),
)

it.live("lets an explicit textarea callback handle Enter instead of submitting", () =>
  Effect.gen(function* () {
    const values: string[] = []
    const editor = yield* Textarea.make({
      id: "custom",
      submitShortcut: "enter",
      value: "draft",
      onSubmit: (value) => {
        values.push(value)
      },
    })
    const root = yield* mount((ui) =>
      ui.el(
        "form",
        {},
        editor.render({}, () => Textarea.Root(ui, editor)),
        ui.el("button", {}, "Save"),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("textarea")).not.toBeNull())
    const form = root.querySelector("form")
    const textarea = root.querySelector("textarea")
    if (!form || !textarea) throw new Error("Missing editor")
    const submits: Event[] = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      submits.push(event)
    })
    textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }))
    expect(values).toEqual(["draft"])
    expect(submits).toHaveLength(0)
  }),
)

it.live("leaves Enter alone outside a form unless the textarea owns a submit callback", () =>
  Effect.gen(function* () {
    const editor = Textarea.local({ id: "standalone", submitShortcut: "enter" })
    const root = yield* mount((ui) => editor.render({}, () => Textarea.Root(ui, editor)))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("textarea")).not.toBeNull())
    const control = root.querySelector("textarea")
    if (!control) throw new Error("Missing textarea")
    const enter = () =>
      control.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" }))
    expect(enter()).toBe(true)
    const form = document.createElement("form")
    form.id = "associated"
    root.append(form)
    control.setAttribute("form", form.id)
    const submitted: Event[] = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      submitted.push(event)
    })
    expect(enter()).toBe(false)
    expect(submitted).toHaveLength(1)
    control.removeAttribute("form")
    expect(enter()).toBe(true)
  }),
)

it.live("submits the first associated button in the textarea's own document", () =>
  Effect.gen(function* () {
    const editor = Textarea.local({ id: "message", submitShortcut: "enter" })
    const root = yield* mount((ui) =>
      ui.el(
        "section",
        {},
        ui.el("button", { form: "reply", type: "submit", name: "intent", value: "send" }, "Send"),
        ui.el(
          "form",
          { id: "reply" },
          editor.render({}, () => Textarea.Root(ui, editor)),
          ui.el("button", { type: "submit", name: "intent", value: "discard" }, "Discard"),
        ),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("textarea")).not.toBeNull())
    const form = root.querySelector("form")
    const control = root.querySelector("textarea")
    if (!form || !control) throw new Error("Missing editor")
    const intents: Array<string | null | undefined> = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      intents.push(event.submitter?.getAttribute("value"))
    })
    // happy-dom shares constructors across windows. Model a frame whose DOM
    // classes differ from the ones in the window running the application.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        vi.stubGlobal("Document", class OtherDocument {})
        vi.stubGlobal("DocumentFragment", class OtherFragment {})
        vi.stubGlobal("HTMLTextAreaElement", class OtherTextarea {})
      }),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    )
    control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    expect(intents).toEqual(["send"])
  }),
)

it.live("keeps textarea submission working when field names shadow form methods", () =>
  Effect.gen(function* () {
    const editor = Textarea.local({ id: "reply-body", submitShortcut: "enter" })
    const root = yield* mount((ui) =>
      ui.el(
        "form",
        { method: "post" },
        ui.el("input", { type: "hidden", name: "getRootNode", value: "one" }),
        ui.el("input", { type: "hidden", name: "requestSubmit", value: "two" }),
        editor.render({}, () => Textarea.Root(ui, editor)),
        ui.el("button", { type: "submit", name: "intent", value: "send" }, "Send"),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("textarea")).not.toBeNull())
    const form = root.querySelector("form")
    const control = root.querySelector("textarea")
    const send = root.querySelector("button")
    if (!form || !control || !send) throw new Error("Missing editor")
    // Browsers expose named inputs ahead of prototype methods. happy-dom does not.
    const expose = (name: string) => Object.defineProperty(form, name, { value: form.elements.namedItem(name) })
    const submitted: Array<HTMLElement | null> = []
    form.addEventListener("submit", (event) => {
      event.preventDefault()
      submitted.push(event.submitter)
    })
    const enter = () =>
      control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    expose("getRootNode")
    enter()
    expect(submitted[0] === send).toBe(true)
    send.remove()
    // happy-dom implements button.click() with form.requestSubmit(), so simulate
    // this collision separately on the path without a submit button.
    expose("requestSubmit")
    enter()
    expect(submitted).toHaveLength(2)
  }),
)

it.live("follows the fieldset around a local button, also when drawn while disabled", () =>
  Effect.gen(function* () {
    const Form = Page.component(
      { state: () => ({ busy: false, draws: 0, save: Button.local({ id: "save" }) }) },
      (_: {}, __, ui) => {
        const { busy, draws, save } = ui.state.value
        return ui.el(
          "div",
          {},
          ui.el("i", { on: { click: () => ui.state.update((s) => ({ ...s, busy: !s.busy })) } }),
          ui.el("b", { on: { click: () => ui.state.update((s) => ({ ...s, draws: s.draws + 1 })) } }, draws),
          ui.el(
            "fieldset",
            { disabled: busy },
            save.render({}, () => Button.Root(ui, save, {}, "Save")),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("section", {}, Form(ui, {})))
    const shown = () => root.querySelector("button")?.hasAttribute("data-disabled")
    yield* Effect.promise(() => expect.poll(shown).toBe(false))
    root.querySelector("i")?.click()
    yield* Effect.promise(() => expect.poll(shown).toBe(true))
    root.querySelector("b")?.click()
    yield* Effect.promise(() => expect.poll(() => root.querySelector("b")?.textContent).toBe("1"))
    root.querySelector("i")?.click()
    yield* Effect.promise(() => expect.poll(shown).toBe(false))
    expect(root.querySelector("button")?.disabled).toBe(false)
  }),
)

it.live("lets an author's aria-label name a select's trigger over its visible label", () =>
  Effect.gen(function* () {
    const Modes = Page.component(
      { state: () => ({ named: Select.local({ id: "named" }), labelled: Select.local({ id: "labelled" }) }) },
      (_: {}, __, ui) => {
        const { named, labelled } = ui.state.value
        return ui.el(
          "div",
          {},
          named.render({}, () =>
            Select.Root(
              ui,
              named,
              {},
              Select.Label(ui, named, {}, "Fetch"),
              Select.Trigger(ui, named, { attrs: { "aria-label": "Request mode" } }),
            ),
          ),
          labelled.render({}, () =>
            Select.Root(
              ui,
              labelled,
              {},
              Select.Label(ui, labelled, {}, "Fetch"),
              Select.Trigger(ui, labelled, { attrs: { "aria-label": " " } }),
            ),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("section", {}, Modes(ui, {})))
    yield* Effect.promise(() => expect.poll(() => root.querySelectorAll("button").length).toBe(2))
    // The SDK settles which label names the trigger after its parts mount.
    yield* Effect.sleep("20 millis")
    // A reference to itself reads the element's own aria-label.
    const reference = (id: string) => root.querySelector(`#${id}-trigger`)?.getAttribute("aria-labelledby")
    expect(reference("named")).toBe("named-trigger")
    expect(reference("labelled")).toBe("labelled-label")
  }),
)
