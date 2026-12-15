import type { TabsTabState } from "@ui-sdk/core/tabs"
import { Context, Effect } from "effect"
import type { ClientNeedsOf, NeedsOf, TemplateElement } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { expect, expectTypeOf, it } from "vitest"
import { Button, Tabs, createParts, partEl, readPartState, resolvePart, whenPart } from "../src/index"
import type { ButtonHandle, TabsHandle } from "../src/index"

it("derives the state and props of a slot from its primitive", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const tabs = yield* Tabs.make({ id: "tabs-1", defaultValue: "a" })
        const state = readPartState(tabs, "tab", { value: "a" })
        expectTypeOf(state).toEqualTypeOf<TabsTabState>()
        const { part } = resolvePart(tabs, "tab", { value: "a" })
        expectTypeOf(part.props.value).toEqualTypeOf<string>()
        expect(state.selected).toBe(true)
        tabs.instance.api.setValue("b")
        expect(readPartState(tabs, "tab", { value: "a" }).selected).toBe(false)
        expect(resolvePart(tabs, "indicator").part.slot).toBe("indicator")
      }),
    ),
  ))

class Focus extends Context.Service<Focus, { readonly focus: () => void }>()("test/ui/Focus") {}
const focus = Page.ref<HTMLButtonElement>()(() => Effect.map(Focus, ({ focus }) => focus()))

// These calls are checked by tsc and never executed.
export function slotContracts(
  ui: Page.TemplateUI,
  button: ButtonHandle,
  tabs: TabsHandle,
  child: TemplateElement<"Shared", "Browser">,
) {
  const control = Button.Root(ui, button, { attrs: { ref: focus() } }, child)
  expectTypeOf<NeedsOf<typeof control>>().toEqualTypeOf<"Shared">()
  expectTypeOf<ClientNeedsOf<typeof control>>().toEqualTypeOf<Focus | "Browser">()
  const tab = Tabs.Tab(ui, tabs, { slotProps: { value: "a" }, attrs: { ref: focus() } })
  expectTypeOf<ClientNeedsOf<typeof tab>>().toEqualTypeOf<Focus>()
  const direct = partEl(ui, button, "root", { tag: "button", attrs: { ref: focus() } })
  expectTypeOf<ClientNeedsOf<typeof direct>>().toEqualTypeOf<Focus>()
  // @ts-expect-error The slot must belong to the chosen primitive.
  createParts(Button.primitive, { tab: "button" })
  // @ts-expect-error A primitive does not accept another primitive's slots.
  resolvePart(button, "tab")
  // @ts-expect-error A tab needs a value.
  resolvePart(tabs, "tab")
  // @ts-expect-error A button cannot be rendered with a tabs handle.
  Button.Root(ui, tabs)
  // @ts-expect-error Slot state cannot be supplied by the caller.
  readPartState<{ invented: number }>(tabs, "list")
  // @ts-expect-error Unknown slots are rejected even by the state reader.
  readPartState(tabs, "missing")
  // @ts-expect-error Slot props are specific to this slot.
  readPartState(tabs, "list", { value: "a" })
  // @ts-expect-error A tab needs its slot props.
  Tabs.Tab(ui, tabs)
  // @ts-expect-error Tabs take string values.
  Tabs.Tab(ui, tabs, { slotProps: { value: 1 } })
  // @ts-expect-error The inferred props must belong to tab.
  partEl(ui, tabs, "tab", { tag: "button" })
  // @ts-expect-error A misspelled slot cannot silently disappear.
  whenPart(ui, tabs, "pannel", { tag: "div" })
  // @ts-expect-error The tab panel is a div.
  Tabs.Panel(ui, tabs, { slotProps: { value: "a" }, attrs: { ref: focus() } })
}
