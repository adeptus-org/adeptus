// @vitest-environment happy-dom
// Each family of controls, drawn through Adeptus as an app draws it, then
// checked against its WAI-ARIA pattern by the SDK: roles, names, references
// between parts and the keys a person presses.
import { checkPattern, settle, type Pattern } from "@ui-sdk/core/testing"
import { Effect, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { Route, Router } from "@adeptus/core"
import * as Navigation from "@adeptus/core/navigation"
import type { TemplateElement } from "@adeptus/core/renderer/template"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { beforeAll, expect, it, vi } from "vitest"
import {
  Accordion,
  Checkbox,
  Collapsible,
  Dialog,
  Listbox,
  Menu,
  RadioGroup,
  Slider,
  Switch,
  Tabs,
  Toolbar,
} from "../src/index"

// happy-dom fills in what a browser has and it lacks, as the SDK's testing
// guide shows. Its page document is not an instance of the global Document,
// which the SDK's id lookups test for, so the global names the page's class.
beforeAll(() => {
  if (!(document instanceof Document)) {
    Object.defineProperty(globalThis, "Document", { value: Object.getPrototypeOf(HTMLDocument.prototype).constructor })
  }
  HTMLElement.prototype.showPopover ??= function () {}
  HTMLElement.prototype.hidePopover ??= function () {}
  Element.prototype.getAnimations ??= () => []
})

const home = Route.define({ id: "home", load: () => Effect.void })
class Site extends Router.Service<Site>()("test/ui/Patterns", Route.tree([{ path: "/", route: home }])) {}

const mount = Effect.fnUntraced(function* (draw: (ui: Page.TemplateUI) => TemplateElement<never, never>) {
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
  yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-slot]")).not.toBeNull())
  return root
})

interface Family {
  readonly pattern: Pattern
  /** Makes the control and says how to draw it, and what opens it first if anything. */
  readonly make: Effect.Effect<
    {
      readonly tick: SubscriptionRef.SubscriptionRef<number>
      readonly draw: (ui: Page.TemplateUI) => TemplateElement<never, never>
      readonly open?: (root: HTMLElement) => void
      readonly target?: (root: HTMLElement) => Element | null
    },
    never,
    Scope.Scope
  >
}

const fruits = ["apple", "pear", "plum"] as const
const press = (selector: string) => (root: HTMLElement) => root.querySelector<HTMLElement>(selector)?.click()

const families: ReadonlyArray<readonly [string, Family]> = [
  [
    "Tabs",
    {
      pattern: "tabs",
      make: Effect.map(Tabs.make({ id: "p-tabs", defaultValue: "apple" }), (tabs) => ({
        tick: tabs.tick,
        draw: (ui) =>
          Tabs.Root(
            ui,
            tabs,
            {},
            Tabs.List(
              ui,
              tabs,
              { attrs: { "aria-label": "Fruit" } },
              ...fruits.map((value) => Tabs.Tab(ui, tabs, { slotProps: { value } }, value)),
            ),
            ...fruits.map((value) => Tabs.Panel(ui, tabs, { slotProps: { value } }, `About ${value}`)),
          ),
      })),
    },
  ],
  [
    "Switch",
    {
      pattern: "switch",
      make: Effect.map(Switch.make({ id: "p-switch", defaultChecked: false }), (toggle) => ({
        tick: toggle.tick,
        draw: (ui) => Switch.Root(ui, toggle, { attrs: { "aria-label": "Compact" } }, Switch.Thumb(ui, toggle)),
      })),
    },
  ],
  [
    "Checkbox",
    {
      pattern: "checkbox",
      make: Effect.map(Checkbox.make({ id: "p-checkbox", defaultChecked: false }), (box) => ({
        tick: box.tick,
        draw: (ui) => Checkbox.Root(ui, box, { attrs: { "aria-label": "Subscribe" } }, Checkbox.Indicator(ui, box)),
      })),
    },
  ],
  [
    "RadioGroup",
    {
      pattern: "radio-group",
      make: Effect.map(RadioGroup.make({ id: "p-radio", defaultValue: "apple" }), (group) => ({
        tick: group.tick,
        draw: (ui) =>
          RadioGroup.Group(
            ui,
            group,
            { attrs: { "aria-label": "Fruit" } },
            ...fruits.map((value) =>
              RadioGroup.Root(ui, group, { slotProps: { value }, attrs: { "aria-label": value } }),
            ),
          ),
      })),
    },
  ],
  [
    "Accordion",
    {
      pattern: "accordion",
      make: Effect.map(Accordion.make({ id: "p-accordion", defaultValue: [] }), (accordion) => ({
        tick: accordion.tick,
        draw: (ui) =>
          Accordion.Root(
            ui,
            accordion,
            {},
            ...fruits.map((value) =>
              Accordion.Item(
                ui,
                accordion,
                { slotProps: { value } },
                Accordion.Header(ui, accordion, {}, Accordion.Trigger(ui, accordion, { slotProps: { value } }, value)),
                Accordion.Panel(ui, accordion, { slotProps: { value } }, `About ${value}`),
              ),
            ),
          ),
      })),
    },
  ],
  [
    "Collapsible",
    {
      pattern: "disclosure",
      make: Effect.map(Collapsible.make({ id: "p-collapsible", defaultOpen: false }), (more) => ({
        tick: more.tick,
        draw: (ui) =>
          Collapsible.Root(
            ui,
            more,
            {},
            Collapsible.Trigger(ui, more, {}, "More"),
            Collapsible.Panel(ui, more, {}, "Details"),
          ),
      })),
    },
  ],
  [
    "Listbox",
    {
      pattern: "listbox",
      make: Effect.map(Listbox.make({ id: "p-listbox" }), (list) => ({
        tick: list.tick,
        draw: (ui) =>
          Listbox.Root(
            ui,
            list,
            { attrs: { "aria-label": "Fruit" } },
            ...fruits.map((value) => Listbox.Item(ui, list, { slotProps: { value } }, value)),
          ),
      })),
    },
  ],
  [
    "Toolbar",
    {
      pattern: "toolbar",
      make: Effect.map(Toolbar.make({ id: "p-toolbar" }), (bar) => ({
        tick: bar.tick,
        draw: (ui) =>
          Toolbar.Root(
            ui,
            bar,
            { attrs: { "aria-label": "Format" } },
            ...["Bold", "Italic", "Underline"].map((label) =>
              Toolbar.Button(ui, bar, { slotProps: { id: label.toLowerCase() } }, label),
            ),
          ),
      })),
    },
  ],
  [
    "Slider",
    {
      pattern: "slider",
      make: Effect.map(Slider.make<number>({ id: "p-slider", min: 0, max: 10, defaultValue: 3 }), (slider) => ({
        tick: slider.tick,
        draw: (ui) =>
          Slider.Root(
            ui,
            slider,
            {},
            Slider.Control(
              ui,
              slider,
              {},
              Slider.Track(ui, slider, {}, Slider.Thumb(ui, slider, { ariaLabel: "Volume" })),
            ),
          ),
      })),
    },
  ],
  [
    "Menu",
    {
      pattern: "menu",
      make: Effect.map(Menu.make({ id: "p-menu" }), (menu) => ({
        tick: menu.tick,
        draw: (ui) =>
          ui.el(
            "div",
            {},
            Menu.Trigger(ui, menu, {}, "Actions"),
            Menu.Content(
              ui,
              menu,
              {},
              ...["Copy", "Paste", "Delete"].map((value) => Menu.Item(ui, menu, { slotProps: { value } }, value)),
            ),
          ),
        open: press('[data-slot="menu-trigger"]'),
        target: (root) => root.querySelector('[role="menu"]'),
      })),
    },
  ],
  [
    "Dialog",
    {
      pattern: "dialog",
      make: Effect.map(Dialog.make({ id: "p-dialog" }), (dialog) => ({
        tick: dialog.tick,
        draw: (ui) =>
          ui.el(
            "div",
            {},
            Dialog.Trigger(ui, dialog, {}, "Invite"),
            Dialog.Content(
              ui,
              dialog,
              {},
              Dialog.Title(ui, dialog, {}, "Invite people"),
              Dialog.Close(ui, dialog, {}, "Done"),
            ),
          ),
        open: press('[data-slot="dialog-trigger"]'),
        target: (root) => root.querySelector('[role="dialog"]'),
      })),
    },
  ],
]

it.each(families)(
  "%s passes its pattern's roles and keys",
  (_name, family) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const control = yield* family.make
          const Drawn = Page.component({ uses: {}, follows: () => ({ control: control.tick }) }, (_props: {}, _s, ui) =>
            control.draw(ui),
          )
          const root = yield* mount((ui) => ui.el("section", {}, Drawn(ui, {})))
          control.open?.(root)
          yield* Effect.promise(settle)
          const target = control.target?.(root) ?? root
          expect(target).not.toBeNull()
          yield* Effect.promise(() => checkPattern(target ?? root, family.pattern))
        }),
      ),
    ),
  15_000,
)

it("says when repeated parts are drawn without what tells them apart", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const logged = vi.fn()
        for (const method of ["log", "info", "warn", "error"] as const) {
          vi.spyOn(console, method).mockImplementation((...args: ReadonlyArray<unknown>) => logged(args.join(" ")))
        }
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.restoreAllMocks()))
        const bar = yield* Toolbar.make({ id: "p-toolbar-ids" })
        yield* mount((ui) =>
          Toolbar.Root(
            ui,
            bar,
            { attrs: { "aria-label": "Format" } },
            Toolbar.Button(ui, bar, {}, "Bold"),
            Toolbar.Button(ui, bar, {}, "Italic"),
          ),
        )
        yield* Effect.promise(() =>
          expect
            .poll(() =>
              logged.mock.calls.flat().filter((line) => String(line).includes('"button" is drawn on two elements')),
            )
            .toHaveLength(1),
        )
      }),
    ),
  ))
