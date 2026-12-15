import { Effect, Predicate } from "effect"
import { describe, expect, it } from "vitest"
import { Accordion, Dialog, SegmentedControl, Slider, Switch, Tabs, Tooltip, resolvePart } from "../src/index"
import * as UI from "../src/index"

it("offers every control both scoped and local in Page.component state", () => {
  const controls = Object.entries(UI).filter(([, value]) => Predicate.hasProperty(value, "make"))
  expect(controls.length).toBeGreaterThan(50)
  expect(controls.filter(([, value]) => !Predicate.hasProperty(value, "local")).map(([name]) => name)).toEqual([])
})

describe("headless UI primitives", () => {
  it("creates scoped handles and cleans up automatically on Scope close", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const tabs = yield* Tabs.make({ id: "tabs-1", defaultValue: "a" })
          expect(tabs.instance.api.getValue()).toBe("a")
          tabs.instance.api.setValue("b")
          expect(tabs.instance.api.getValue()).toBe("b")

          const seg = yield* SegmentedControl.make({ id: "segmented-control-2", defaultValue: "C" })
          expect(seg.instance.api.getValue()).toBe("C")
          seg.instance.api.setValue("F")
          expect(seg.instance.api.getValue()).toBe("F")

          const sw = yield* Switch.make({ id: "switch-3", defaultChecked: true })
          expect(sw.instance.api.getChecked()).toBe(true)
          sw.instance.api.setChecked(false)
          expect(sw.instance.api.getChecked()).toBe(false)

          const dlg = yield* Dialog.make({ id: "dialog-4", defaultOpen: false })
          expect(resolvePart(dlg, "content").present).toBe(false)
          dlg.instance.api.setOpen(true)
          expect(resolvePart(dlg, "content").present).toBe(true)

          const sld = yield* Slider.make({ id: "slider-5", min: 0, max: 10, defaultValue: 3 })
          expect(sld.instance.api.getValue()).toBe(3)
          sld.instance.api.setValue(7)
          expect(sld.instance.api.getValue()).toBe(7)

          const acc = yield* Accordion.make({ id: "accordion-6", defaultValue: ["item-1"] })
          expect(acc.instance.api.getValue()).toEqual(["item-1"])

          const tip = yield* Tooltip.make({ id: "tooltip-7", delay: 100 })
          expect(tip.instance.api.isOpen()).toBe(false)
          tip.instance.api.setOpen(true)
          expect(tip.instance.api.isOpen()).toBe(true)
        }),
      ),
    )
  })
})
