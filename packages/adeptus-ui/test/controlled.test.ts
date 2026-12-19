import { Context, Effect, Option, Result } from "effect"
import { Page } from "@adeptus/core/web"
import { describe, htmlOf } from "@adeptus/core/renderer/template"
import { expect, it, vi } from "@effect/vitest"
import { Drawer, Slider, Switch, Tabs, type SegmentedControlHandle } from "../src/index"

it("renders an open drawer without a trigger or a server-side commit", () => {
  const ui = Page.ui(Context.empty())
  const sheet = Drawer.local({ id: "sheet", side: "end" })
  const markup = sheet.render({ open: true, onOpenChange: () => Effect.void }, () =>
    ui.el(
      "div",
      {},
      Drawer.Backdrop(ui, sheet),
      Drawer.Viewport(ui, sheet, {}, Drawer.Content(ui, sheet, {}, "Hello")),
    ),
  )
  const html = htmlOf(
    Result.getOrThrow(describe(markup, { render: Option.none(), cache: Option.none(), prefix: "" })).node,
  )
  expect(html).toContain('role="dialog"')
  expect(html).toContain("Hello")
  expect(sheet.instance.get().open).toBe(false)
})

it.effect("projects the controlled values into SSR markup without mutating the server instance", () =>
  Effect.gen(function* () {
    const ui = Page.ui(Context.empty())
    const onChange = vi.fn()
    const tabs = yield* Tabs.make<"daily" | "air">({ id: "forecast", value: "daily", onValueChange: onChange })
    const slider = yield* Slider.make<number>({ id: "hours", max: 23, value: 0, onValueChange: onChange })
    const toggle = yield* Switch.make({ id: "cinema", checked: true, onCheckedChange: onChange })
    const markup = ui.el(
      "section",
      {},
      tabs.render({ value: "air" }, () => Tabs.Tab(ui, tabs, { slotProps: { value: "air" } })),
      slider.render({ value: 15 }, () => Slider.Thumb(ui, slider)),
      toggle.render({ checked: false }, () => Switch.Root(ui, toggle)),
    )
    const html = htmlOf(
      Result.getOrThrow(
        describe(markup, {
          render: Option.none(),
          cache: Option.none(),
          prefix: "",
        }),
      ).node,
    )
    expect(html).toContain('id="forecast-tab-air"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('id="hours-thumb-0"')
    expect(html).toContain('value="15"')
    expect(html).toContain('aria-checked="false"')
    expect(tabs.instance.api.getValue()).toBe("daily")
    expect(toggle.instance.api.getChecked()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  }),
)

export function controlContracts(unit: SegmentedControlHandle<"C" | "F">) {
  unit.render({ value: "C" }, () => "C")
  // @ts-expect-error Controlled updates respect the primitive's value type.
  unit.render({ value: "K" }, () => "K")
  // @ts-expect-error An id belongs to the instance for its full lifetime.
  unit.render({ id: "other" }, () => "C")
}

it("renders local controls for two SSR instances with independent ids and values", () => {
  const ui = Page.ui(Context.empty())
  const panel = (id: string, checked: boolean) => {
    const toggle = Switch.local({ id, checked })
    expect(toggle.instance.id).toBe(id)
    return toggle.render({ checked }, () => Switch.Root(ui, toggle))
  }
  const markup = ui.el("main", {}, panel("first", false), panel("second", true))
  const html = htmlOf(
    Result.getOrThrow(
      describe(markup, {
        render: Option.none(),
        cache: Option.none(),
        prefix: "",
      }),
    ).node,
  )
  expect(html.match(/aria-checked="(true|false)"/g)).toEqual(['aria-checked="false"', 'aria-checked="true"'])
})
