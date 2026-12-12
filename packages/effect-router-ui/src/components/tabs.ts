import { tabsIndicator } from "@ui-sdk/core/renderer"
import { tabs, type TabsOptions } from "@ui-sdk/core/tabs"
import { Effect } from "effect"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type TabsHandle = PrimitiveHandle<typeof tabs>

const parts = createParts(tabs, {
  root: "div",
  list: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  tab: { tag: "button", defaultAttrs: { type: "button" } },
  panel: "div",
})

export const Tabs = {
  primitive: tabs,
  make: <T extends string = string>(options?: TabsOptions<T>) =>
    Effect.tap(makePrimitive<typeof tabs, T>(tabs, options), (handle) =>
      Effect.sync(() => {
        handle.instance.use(tabsIndicator)
      })),
  ...parts,
} as const

export type { TabsOptions }
