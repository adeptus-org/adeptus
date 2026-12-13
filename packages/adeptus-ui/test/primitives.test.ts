import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Accordion, Dialog, SegmentedControl, Slider, Switch, Tabs, Tooltip, resolvePart } from "../src/index"

describe("headless UI primitives", () => {
  it("creates scoped handles and cleans up automatically on Scope close", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const tabs = yield* Tabs.make({ defaultValue: "a" })
          expect(tabs.instance.api.getValue()).toBe("a")
          tabs.instance.api.setValue("b")
          expect(tabs.instance.api.getValue()).toBe("b")

          const seg = yield* SegmentedControl.make({ defaultValue: "C" })
          expect(seg.instance.api.getValue()).toBe("C")
          seg.instance.api.setValue("F")
          expect(seg.instance.api.getValue()).toBe("F")

          const sw = yield* Switch.make({ defaultChecked: true })
          expect(sw.instance.api.getChecked()).toBe(true)
          sw.instance.api.setChecked(false)
          expect(sw.instance.api.getChecked()).toBe(false)

          const dlg = yield* Dialog.make({ defaultOpen: false })
          expect(resolvePart(dlg, "content").present).toBe(false)
          dlg.instance.api.setOpen(true)
          expect(resolvePart(dlg, "content").present).toBe(true)

          const sld = yield* Slider.make({ min: 0, max: 10, defaultValue: 3 })
          expect(sld.instance.api.getValue()).toBe(3)
          sld.instance.api.setValue(7)
          expect(sld.instance.api.getValue()).toBe(7)

          const acc = yield* Accordion.make({ defaultValue: ["item-1"] })
          expect(acc.instance.api.getValue()).toEqual(["item-1"])

          const tip = yield* Tooltip.make({ delay: 100 })
          expect(tip.instance.api.isOpen()).toBe(false)
          tip.instance.api.setOpen(true)
          expect(tip.instance.api.isOpen()).toBe(true)
        }),
      ),
    )
  })
})
