// @vitest-environment happy-dom
import { createSwitchController } from "@ui-sdk/core/switch"
import { Context, Effect, Option, Ref, SubscriptionRef } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import * as Cache from "@adeptus/core/cache"
import { App, Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it, vi } from "@effect/vitest"
import { Dialog, Drawer, HoverCard, Menu, Popover, SegmentedControl, Select, Switch, resolvePart } from "../src/index"

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Controlled", Route.tree([{ path: "/", route: home }])) {}
type Unit = "C" | "F"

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

it.live("keeps two selectors on one ref, retaining the same focused item without echoing external updates", () =>
  Effect.gen(function* () {
    const unit = yield* SubscriptionRef.make<Unit>("C")
    const onValueChange = vi.fn((value: Unit | null) =>
      Effect.forEach(Option.toArray(Option.fromNullOr(value)), (next) => SubscriptionRef.set(unit, next)),
    )
    const controls = yield* Effect.forEach(["header", "dialog"], (id) =>
      SegmentedControl.make<Unit>({ id, value: "C", onValueChange }),
    )
    const Selectors = Page.component({ uses: {}, follows: () => ({ unit }) }, (_props: {}, _services, ui, now) =>
      ui.el(
        "section",
        {},
        ...controls.map((control) =>
          control.render({ value: now.unit }, () =>
            SegmentedControl.Root(
              ui,
              control,
              {},
              SegmentedControl.Item(ui, control, { slotProps: { value: "C" } }, "C"),
              SegmentedControl.Item(ui, control, { slotProps: { value: "F" } }, "F"),
            ),
          ),
        ),
      ),
    )
    const commits = controls.map((control) => vi.spyOn(control.instance, "setOptions"))
    const root = yield* mount((ui) => Selectors(ui, {}))

    const selected = () => Array.from(root.querySelectorAll('[aria-checked="true"]'), (el) => el.textContent)
    yield* Effect.promise(() => expect.poll(selected).toEqual(["C", "C"]))
    for (const commit of commits) commit.mockClear()
    const first = root.querySelector("button")!
    first.focus()
    yield* SubscriptionRef.set(unit, "F")
    yield* Effect.promise(() => expect.poll(selected).toEqual(["F", "F"]))
    expect(root.querySelector("button")).toBe(first)
    expect(document.activeElement).toBe(first)
    expect(onValueChange).not.toHaveBeenCalled()
    expect(controls.map((c) => c.instance.api.getValue())).toEqual(["F", "F"])
    for (const commit of commits) expect(commit).toHaveBeenCalledTimes(1)

    first.click()
    yield* Effect.promise(() => expect.poll(selected).toEqual(["C", "C"]))
    expect(yield* SubscriptionRef.get(unit)).toBe("C")
    expect(onValueChange).toHaveBeenCalledTimes(1)
  }),
)

it.live("keeps a controlled radio's explicit reset default separate from its rendered value", () =>
  Effect.gen(function* () {
    const mode = SegmentedControl.local<string>({ id: "mode", name: "mode", value: "plan", defaultValue: "plan" })
    const root = yield* mount((ui) =>
      mode.render({ value: "build" }, () =>
        ui.el(
          "form",
          {},
          ...["plan", "build"].map((value) => SegmentedControl.Input(ui, mode, { slotProps: { value } })),
        ),
      ),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("form")).not.toBeNull())
    const form = root.querySelector("form")
    if (!form) throw new Error("Missing form")
    expect(new FormData(form).get("mode")).toBe("build")
    form.reset()
    expect(new FormData(form).get("mode")).toBe("plan")
  }),
)

it.live("preserves the native reset default when an uncontrolled segmented control redraws", () =>
  Effect.gen(function* () {
    const control = yield* SegmentedControl.make({ id: "mode", name: "mode", defaultValue: "plan" })
    const values = ["plan", "build"]
    const Mode = Page.component({ uses: {}, follows: () => ({ tick: control.tick }) }, (_, __, ui) =>
      control.render({}, () =>
        SegmentedControl.Root(
          ui,
          control,
          { attrs: { "aria-label": "Mode" } },
          ...values.map((value) => SegmentedControl.Item(ui, control, { slotProps: { value } }, value)),
          ...values.map((value) => SegmentedControl.Input(ui, control, { slotProps: { value } })),
        ),
      ),
    )
    const root = yield* mount((ui) => ui.el("form", {}, Mode(ui, {})))
    yield* Effect.promise(() =>
      expect.poll(() => root.querySelector('[aria-checked="true"]')?.textContent).toBe("plan"),
    )
    const form = root.querySelector("form")
    if (!form) throw new Error("Missing form")
    control.instance.api.setValue("build")
    yield* Effect.promise(() =>
      expect.poll(() => form.querySelector('[aria-checked="true"]')?.textContent).toBe("build"),
    )
    expect(new FormData(form).get("mode")).toBe("build")
    expect(form.querySelector("input[checked]")?.getAttribute("value")).toBe("plan")
    form.reset()
    expect(new FormData(form).get("mode")).toBe("plan")
  }),
)

it.live("keeps the previous options after a failed draw and delivers new callbacks without a second draw", () =>
  Effect.gen(function* () {
    const ui = Page.ui(Context.empty())
    const initial = vi.fn()
    const next = vi.fn()
    const toggle = yield* Switch.make({ id: "switch-2", checked: true, onCheckedChange: initial })
    const before = resolvePart(toggle, "root").part
    expect(() =>
      toggle.render({ checked: false }, () => {
        throw new Error("failed")
      }),
    ).toThrow("failed")
    expect(toggle.instance.api.getChecked()).toBe(true)

    const skipped = toggle.render({ checked: false, onCheckedChange: next }, () => Switch.Root(ui, toggle))
    expect(skipped.attrs["aria-checked"]).toBe("false")
    expect(toggle.instance.api.getChecked()).toBe(true)

    const commit = vi.fn()
    const bind = Page.ref<HTMLButtonElement>()(() => Effect.void)
    const checked = yield* SubscriptionRef.make(true)
    const Controlled = Page.component({ uses: {}, follows: () => ({ checked }) }, (_props: {}, _services, ui, now) =>
      toggle.render({ checked: now.checked, onCheckedChange: next }, () =>
        Switch.Root(ui, toggle, { attrs: { ref: { ...bind(), commit } } }),
      ),
    )
    const root = yield* mount((draw) => Controlled(draw, {}))
    yield* Effect.promise(() => expect.poll(() => before.el).toBeDefined())
    const mountedTick = yield* SubscriptionRef.get(toggle.tick)
    commit.mockClear()
    yield* SubscriptionRef.set(checked, false)
    yield* Effect.promise(() => expect.poll(() => toggle.instance.api.getChecked()).toBe(false))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith(root.querySelector("button"))
    expect(yield* SubscriptionRef.get(toggle.tick)).toBe(mountedTick)
    expect(resolvePart(toggle, "root").part).toBe(before)
    expect(next).not.toHaveBeenCalled()
    toggle.instance.api.setChecked(true)
    expect(initial).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledTimes(1)
    expect(toggle.instance.api.getChecked()).toBe(false)
  }),
)

it.effect("publishes an internal write once regardless of part count and stops after disposal", () =>
  Effect.gen(function* () {
    const toggle = yield* Switch.make({ id: "switch-3", defaultChecked: false })
    resolvePart(toggle, "root")
    resolvePart(toggle, "thumb")
    toggle.instance.api.setChecked(true)
    expect(yield* SubscriptionRef.get(toggle.tick)).toBe(1)
    toggle.destroy()
    toggle.instance.api.setChecked(false)
    expect(yield* SubscriptionRef.get(toggle.tick)).toBe(1)
  }),
)

it.live("drops a removed option while retaining its mounted siblings and their controller", () =>
  Effect.gen(function* () {
    const visible = yield* SubscriptionRef.make(true)
    const control = yield* SegmentedControl.make<Unit>({ id: "segmented-control-4", value: "C" })
    const Selector = Page.component({ uses: {}, follows: () => ({ visible }) }, (_props: {}, _services, ui, now) =>
      control.render({ value: "C" }, () =>
        SegmentedControl.Root(
          ui,
          control,
          {},
          SegmentedControl.Item(ui, control, { slotProps: { value: "C" } }, "C"),
          ui.when(now.visible, () => SegmentedControl.Item(ui, control, { slotProps: { value: "F" } }, "F")),
        ),
      ),
    )
    const root = yield* mount((ui) => Selector(ui, {}))
    const count = () => root.querySelectorAll("button").length
    const item = (value: Unit) => resolvePart(control, "item", { value }).part
    yield* Effect.promise(() => expect.poll(count).toBe(2))
    const first = item("C")
    const removed = item("F")
    expect(removed.el).toBeDefined()
    yield* SubscriptionRef.set(visible, false)
    yield* Effect.promise(() => expect.poll(() => removed.el).toBeUndefined())
    expect(count()).toBe(1)
    yield* SubscriptionRef.set(visible, true)
    yield* Effect.promise(() => expect.poll(count).toBe(2))
    expect(item("F")).not.toBe(removed)
    expect(item("C")).toBe(first)
  }),
)

it.live("keeps local controllers only on committed roots, including rebinds of an author's ref", () =>
  Effect.gen(function* () {
    const controller = createSwitchController()
    const initial = vi.fn()
    const toggle = Switch.local({ id: "paths", checked: true, controller, onCheckedChange: initial })
    const skipped = toggle.render({ checked: false }, () => Switch.Root(Page.ui(Context.empty()), toggle))
    expect(skipped.attrs["aria-checked"]).toBe("false")
    expect(toggle.instance.api.getChecked()).toBe(true)
    expect(controller.getChecked()).toBeUndefined()

    const visible = yield* SubscriptionRef.make(true)
    const checked = yield* SubscriptionRef.make(true)
    const onCheckedChange = (next: boolean) => SubscriptionRef.set(checked, next)
    const mounted = vi.fn()
    const bind = Page.ref<HTMLButtonElement, { checked: boolean }>()((_, props) =>
      Effect.sync(() => {
        mounted(props.checked)
      }),
    )
    const Control = Page.component(
      { uses: {}, follows: () => ({ checked, visible }) },
      (_props: {}, _services, ui, now) =>
        ui.el(
          "div",
          {},
          ui.when(now.visible, () =>
            toggle.render({ checked: now.checked, onCheckedChange }, () =>
              Switch.Root(ui, toggle, { attrs: { ref: bind({ checked: now.checked }) } }, Switch.Thumb(ui, toggle)),
            ),
          ),
        ),
    )
    yield* Effect.scoped(
      Effect.gen(function* () {
        const root = yield* mount((ui) => Control(ui, {}))
        yield* Effect.promise(() => expect.poll(() => controller.getChecked()).toBe(true))
        controller.toggle()
        yield* Effect.promise(() => expect.poll(() => controller.getChecked()).toBe(false))
        expect(mounted.mock.calls).toEqual([[true], [false]])
        expect(root.querySelector("button")?.getAttribute("aria-checked")).toBe("false")
        expect(initial).not.toHaveBeenCalled()

        yield* SubscriptionRef.set(visible, false)
        yield* Effect.promise(() => expect.poll(() => controller.getChecked()).toBeUndefined())
        expect(resolvePart(toggle, "root").part.el).toBeUndefined()
        yield* SubscriptionRef.set(visible, true)
        yield* Effect.promise(() => expect.poll(() => controller.getChecked()).toBe(false))
        controller.toggle()
        yield* Effect.promise(() => expect.poll(() => controller.getChecked()).toBe(true))
      }),
    )
    expect(controller.getChecked()).toBeUndefined()
  }),
)

it.live("updates a focused switch from a save without echoing it or replacing the editor", () =>
  Effect.gen(function* () {
    const enabled = yield* Ref.make(false)
    const changed = vi.fn(() => Effect.void)
    const Editor = Page.component(
      { state: () => ({ toggle: Switch.local({ id: "alerts", checked: false, onCheckedChange: changed }) }) },
      ({ checked }: { checked: boolean }, _services, ui) => {
        const { toggle } = ui.state.value
        return toggle.render({ checked }, () =>
          ui.el(
            "section",
            {},
            ui.el("input", { name: "draft" }),
            Switch.Root(ui, toggle, {}, Switch.Thumb(ui, toggle)),
          ),
        )
      },
    )
    const settings = Page.define({
      path: "/",
      load: () => Ref.get(enabled),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(enabled, true) }) }),
      view: (page, ui) => Editor(ui, { checked: page.data }),
    })
    const root = document.createElement("main")
    document.body.append(root)
    yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
    const running = yield* Effect.acquireRelease(
      Effect.promise(() =>
        start(App.define({ pages: [settings] }), {
          root,
          cache: Cache.none,
          navigation: Navigation.layerMemory("https://app.test/"),
        }),
      ),
      (app) => Effect.promise(() => app.dispose()),
    )
    yield* Effect.promise(() => expect.poll(() => root.querySelector("button")).not.toBeNull())
    const button = root.querySelector("button")
    const draft = root.querySelector("input")
    if (!button || !draft) return yield* Effect.die("Editor did not mount")
    expect(button.getAttribute("aria-checked")).toBe("false")
    draft.value = "unfinished"
    button.focus()
    yield* Effect.promise(() => running.act(settings, "save", "/"))
    yield* Effect.promise(() => expect.poll(() => button.getAttribute("aria-checked")).toBe("true"))
    expect(document.activeElement).toBe(button)
    expect(root.querySelector("input")?.value).toBe("unfinished")
    expect(changed).not.toHaveBeenCalled()
  }),
)

it.live("opens a triggerless drawer from external state and lets its close button dismiss it", () =>
  Effect.gen(function* () {
    const open = yield* SubscriptionRef.make(false)
    const Sheet = Page.component(
      { state: () => ({ sheet: Drawer.local({ id: "sheet" }) }), follows: () => ({ open }) },
      (_, __, ui, now) => {
        const { sheet } = ui.state.value
        return sheet.render({ open: now.open, onOpenChange: (next) => SubscriptionRef.set(open, next) }, () =>
          ui.el(
            "section",
            {},
            Drawer.Viewport(ui, sheet, {}, Drawer.Content(ui, sheet, {}, Drawer.Close(ui, sheet, {}, "Close"))),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Sheet(ui, {})))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("section")).not.toBeNull())
    const close = () => root.querySelector<HTMLButtonElement>('[role="dialog"] button')
    expect(close()).toBeNull()
    yield* SubscriptionRef.set(open, true)
    yield* Effect.promise(() => expect.poll(close).not.toBeNull())
    close()?.click()
    yield* Effect.promise(() => expect.poll(close).toBeNull())
    yield* SubscriptionRef.set(open, true)
    yield* Effect.promise(() => expect.poll(close).not.toBeNull())
  }),
)

it.live("draws a local drawer's data-side from the side given to render, as it changes while open", () =>
  Effect.gen(function* () {
    const side = yield* SubscriptionRef.make<"end" | "top">("end")
    const Sheet = Page.component(
      { state: () => ({ sheet: Drawer.local({ id: "side-sheet" }) }), follows: () => ({ side }) },
      (_, __, ui, now) => {
        const { sheet } = ui.state.value
        return sheet.render({ open: true, side: now.side, modal: false }, () =>
          ui.el(
            "section",
            {},
            Drawer.Viewport(ui, sheet, {}, Drawer.Content(ui, sheet, {}, Drawer.Title(ui, sheet, {}, "Filters"))),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Sheet(ui, {})))
    const sides = () =>
      Array.from(root.querySelectorAll('[data-slot="drawer-viewport"], [data-slot="drawer-content"]'), (el) =>
        el.getAttribute("data-side"),
      )
    yield* Effect.promise(() => expect.poll(sides).toEqual(["right", "right"]))
    yield* SubscriptionRef.set(side, "top")
    yield* Effect.promise(() => expect.poll(sides).toEqual(["top", "top"]))
    yield* SubscriptionRef.set(side, "end")
    yield* Effect.promise(() => expect.poll(sides).toEqual(["right", "right"]))
  }),
)

it.live("checks a menu's radio item from its group's value at first opening, as it changes and as one is chosen", () =>
  Effect.gen(function* () {
    const order = yield* SubscriptionRef.make("date")
    const Sort = Page.component(
      { state: () => ({ open: false, menu: Menu.local({ id: "sort" }) }), follows: () => ({ order }) },
      (_: {}, __, ui, now) => {
        const { open, menu } = ui.state.value
        const group = {
          name: "by",
          value: now.order,
          onValueChange: (next: string) => SubscriptionRef.set(order, next),
        }
        return menu.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
          ui.el(
            "section",
            {},
            Menu.Trigger(ui, menu, {}, "Sort"),
            Menu.Content(
              ui,
              menu,
              {},
              Menu.RadioGroup(
                ui,
                menu,
                { slotProps: group },
                Menu.RadioItem(ui, menu, { slotProps: { value: "name" } }, "name"),
                // An item may also name its group itself.
                Menu.RadioItem(ui, menu, { slotProps: { value: "date", group: "by" } }, "date"),
              ),
            ),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Sort(ui, {})))
    const trigger = () => root.querySelector<HTMLElement>("#sort-trigger")
    yield* Effect.promise(() => expect.poll(trigger).not.toBeNull())
    const items = () => Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    const checked = () => items().map((item) => item.getAttribute("aria-checked"))
    trigger()?.click()
    yield* Effect.promise(() => expect.poll(checked).toEqual(["false", "true"]))
    yield* SubscriptionRef.set(order, "name")
    yield* Effect.promise(() => expect.poll(checked).toEqual(["true", "false"]))
    items()[1]?.click()
    yield* Effect.promise(() => expect.poll(checked).toEqual(["false", "true"]))
    expect(yield* SubscriptionRef.get(order)).toBe("date")
  }),
)

it.live("keeps a menu's radio groups apart when their items share values, each with its own indicator", () =>
  Effect.gen(function* () {
    const chosen = yield* SubscriptionRef.make({ sort: "date", group: "date" })
    const View = Page.component(
      { state: () => ({ open: false, menu: Menu.local({ id: "view" }) }), follows: () => ({ chosen }) },
      (_: {}, __, ui, now) => {
        const { open, menu } = ui.state.value
        const group = (name: "sort" | "group") =>
          Menu.RadioGroup(
            ui,
            menu,
            {
              slotProps: {
                name,
                value: now.chosen[name],
                onValueChange: (next: string) => SubscriptionRef.update(chosen, (all) => ({ ...all, [name]: next })),
              },
            },
            ...["name", "date"].map((value) =>
              Menu.RadioItem(
                ui,
                menu,
                { slotProps: { value } },
                value,
                Menu.ItemIndicator(ui, menu, { slotProps: { item: "radio-item", itemKey: value } }, "*"),
              ),
            ),
          )
        return menu.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
          ui.el(
            "section",
            {},
            Menu.Trigger(ui, menu, {}, "View"),
            Menu.Content(ui, menu, {}, group("sort"), group("group")),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, View(ui, {})))
    const trigger = () => root.querySelector<HTMLElement>("#view-trigger")
    yield* Effect.promise(() => expect.poll(trigger).not.toBeNull())
    const items = () => Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    const shown = () => items().map((item) => `${item.textContent} ${item.getAttribute("aria-checked")}`)
    trigger()?.click()
    yield* Effect.promise(() => expect.poll(shown).toEqual(["name false", "date* true", "name false", "date* true"]))
    items()[0]?.click()
    yield* Effect.promise(() => expect.poll(shown).toEqual(["name* true", "date false", "name false", "date* true"]))
    items()[2]?.click()
    yield* Effect.promise(() => expect.poll(shown).toEqual(["name* true", "date false", "name* true", "date false"]))
  }),
)

it.live("draws a local popup as the sheet it opens as", () =>
  Effect.gen(function* () {
    // A sheet cancels its animation as it leaves, which happy-dom reports as an unhandled rejection.
    const cancel = vi.spyOn(Animation.prototype, "cancel").mockImplementation(() => {})
    yield* Effect.addFinalizer(() => Effect.sync(() => cancel.mockRestore()))
    const layout = yield* SubscriptionRef.make<"closed" | "sheet">("closed")
    const Popups = Page.component(
      {
        state: () => ({
          menu: Menu.local({ id: "menu" }),
          popover: Popover.local({ id: "popover" }),
          select: Select.local({ id: "select" }),
        }),
        follows: () => ({ layout }),
      },
      (_: {}, __, ui, now) => {
        const { menu, popover, select } = ui.state.value
        const next = now.layout === "closed" ? { open: false } : ({ open: true, presentation: now.layout } as const)
        return ui.el(
          "section",
          {},
          menu.render(next, () => Menu.Content(ui, menu, {}, "Menu")),
          popover.render(next, () => Popover.Content(ui, popover, {}, "Popover")),
          select.render(next, () => Select.Content(ui, select, {}, "Select")),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Popups(ui, {})))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("section")).not.toBeNull())
    const drawn = () =>
      Array.from(root.querySelectorAll("[data-presentation]"), (el) => el.getAttribute("data-presentation"))
    yield* SubscriptionRef.set(layout, "sheet")
    yield* Effect.promise(() => expect.poll(drawn).toEqual(["sheet", "sheet", "sheet"]))
  }),
)

it.live("unmounts a local dialog and its backdrop after closing and draws fresh content on reopen", () =>
  Effect.gen(function* () {
    const Invite = Page.component(
      {
        state: () => ({ open: false, dialog: Dialog.local({ id: "invite", open: false }) }),
      },
      (_props: {}, _services, ui) => {
        const { open, dialog } = ui.state.value
        return dialog.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
          ui.el(
            "section",
            {},
            Dialog.Trigger(ui, dialog, {}, "Invite"),
            Dialog.Backdrop(ui, dialog),
            Dialog.Content(
              ui,
              dialog,
              {},
              Dialog.Title(ui, dialog, {}, "Invite people"),
              Dialog.Close(ui, dialog, {}, "Cancel"),
            ),
          ),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Invite(ui, {})))
    const trigger = () => root.querySelector<HTMLButtonElement>('[data-slot="dialog-trigger"]')
    yield* Effect.promise(() => expect.poll(trigger).not.toBeNull())
    expect(root.querySelector("h2")).toBeNull()
    trigger()?.click()
    yield* Effect.promise(() => expect.poll(() => root.querySelector("h2")?.textContent).toBe("Invite people"))
    expect(trigger()?.hasAttribute("data-open")).toBe(true)
    const content = root.querySelector('[data-slot="dialog-content"]')
    expect(root.querySelector('[data-slot="dialog-backdrop"]')).not.toBeNull()
    root.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click()
    yield* Effect.promise(() =>
      expect.poll(() => root.querySelector('[data-slot="dialog-content"], [data-slot="dialog-backdrop"]')).toBeNull(),
    )
    trigger()?.click()
    yield* Effect.promise(() => expect.poll(() => root.querySelector("h2")?.textContent).toBe("Invite people"))
    expect(root.querySelector('[data-slot="dialog-content"]')).not.toBe(content)
  }),
)

it.live("unmounts a local hover card after Escape closes a keyboard preview", () =>
  Effect.gen(function* () {
    const Mention = Page.component(
      { state: () => ({ open: false, card: HoverCard.local({ id: "mention", open: false, delay: 0 }) }) },
      (_props: {}, _services, ui) => {
        const { open, card } = ui.state.value
        return card.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
          ui.el("span", {}, HoverCard.Trigger(ui, card, {}, "@ada"), HoverCard.Content(ui, card, {}, "Ada Lovelace")),
        )
      },
    )
    const root = yield* mount((ui) => ui.el("main", {}, Mention(ui, {})))
    const trigger = () => root.querySelector("button")
    const content = () => root.querySelector('[data-slot="hover-card-content"]')
    yield* Effect.promise(() => expect.poll(trigger).not.toBeNull())
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }))
    trigger()?.focus()
    yield* Effect.promise(() => expect.poll(() => content()?.textContent).toBe("Ada Lovelace"))
    trigger()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    yield* Effect.promise(() => expect.poll(() => trigger()?.hasAttribute("data-open")).toBe(false))
    yield* Effect.promise(() => expect.poll(content).toBeNull())
  }),
)

// A scoped control redraws only where a component follows its tick. Where
// nothing does, the log says which control and how to follow it.
const staleWarnings = () => {
  const logged = vi.fn()
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: ReadonlyArray<unknown>) => logged(args.join(" ")))
  }
  return () => logged.mock.calls.flat().filter((line) => String(line).includes("nothing drew it again"))
}

it.live.each([
  ["a template that does not follow its tick", false, 1],
  ["a component that follows its tick", true, 0],
] as const)(
  "says once when a changed control is drawn by %s",
  ([_name, follows, warnings]) =>
    Effect.gen(function* () {
      const stale = staleWarnings()
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.restoreAllMocks()))
      const dialog = yield* Dialog.make({ id: `invite-${follows}`, defaultOpen: false })
      const draw = (ui: Page.TemplateUI) =>
        ui.el(
          "section",
          {},
          Dialog.Trigger(ui, dialog, {}, "Invite"),
          Dialog.Content(ui, dialog, {}, Dialog.Title(ui, dialog, {}, "Invite people")),
        )
      const Followed = Page.component({ uses: {}, follows: () => ({ dialog: dialog.tick }) }, (_props: {}, _s, ui) =>
        draw(ui),
      )
      const root = yield* mount((ui) => (follows ? Followed(ui, {}) : draw(ui)))
      const trigger = () => root.querySelector<HTMLButtonElement>('[data-slot="dialog-trigger"]')
      yield* Effect.promise(() => expect.poll(trigger).not.toBeNull())
      trigger()?.click()
      yield* Effect.sleep("1500 millis")
      dialog.instance.api.setOpen(false)
      yield* Effect.sleep("1500 millis")
      expect(stale()).toHaveLength(warnings)
      expect(root.querySelector("h2") !== null).toBe(false)
    }),
  10_000,
)
