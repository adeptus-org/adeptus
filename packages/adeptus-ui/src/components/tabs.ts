import { tabsIndicator } from "@ui-sdk/core/renderer"
import { tabs, type TabsOptions } from "@ui-sdk/core/tabs"
import { Effect } from "effect"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type TabsHandle<T extends string = string> = PrimitiveHandle<typeof tabs, T>

const parts = createParts(tabs, {
  root: "div",
  list: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  tab: { tag: "button", defaultAttrs: { type: "button" } },
  panel: "div",
  "tab-icon": "span",
})

export const Tabs = {
  primitive: tabs,
  make: <T extends string = string>(options: PrimitiveInit<TabsOptions<T>>) =>
    Effect.tap(makePrimitive<typeof tabs, T>(tabs, options), (handle) =>
      Effect.sync(() => {
        handle.instance.use(tabsIndicator)
      })),
  local: <T extends string = string>(options: PrimitiveInit<TabsOptions<T>>) => {
    const handle = localPrimitive<typeof tabs, T>(tabs, options)
    handle.instance.use(tabsIndicator)
    return handle
  },
  ...parts,
} as const

export type { TabsOptions }
