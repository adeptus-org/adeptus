import { tabsIndicator, tabsItemIcons } from "@ui-sdk/core/renderer"
import { tabs, type TabsOptions as SdkTabsOptions } from "@ui-sdk/core/tabs"
import { Effect } from "effect"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Tabs.make` returns. Parts take it, or a `Tabs.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TabsHandle<T extends string = string> = PrimitiveHandle<typeof tabs, T>

const parts = createParts(tabs, {
  root: "div",
  list: "div",
  indicator: { tag: "span", defaultAttrs: { "aria-hidden": "true" }, feature: tabsIndicator },
  tab: { tag: "button", defaultAttrs: { type: "button" } },
  panel: "div",
  "tab-icon": { tag: "span", feature: tabsItemIcons },
})

/**
 * Tabs that show one panel at a time.
 *
 * Follows the WAI-ARIA tabs pattern from `@ui-sdk/core`: `List` is a `tablist` of `Tab` tabs,
 * each `Panel` is a `tabpanel` labelled by its tab, and `Indicator` marks the selected tab.
 * Pass each tab's `value` to its tab and panel. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Tabs } from "@adeptus/ui/tabs"
 *
 * const sections = ["overview", "activity"] as const
 *
 * export const Project = Page.component({
 *   state: () => ({ tab: "overview", tabs: Tabs.local({ id: "project-tabs" }) }),
 * }, (_, __, ui) => {
 *   const { tab, tabs } = ui.state.value
 *   return tabs.render({
 *     value: tab,
 *     onValueChange: value => ui.state.update(s => ({ ...s, tab: value ?? s.tab })),
 *   }, () => Tabs.Root(ui, tabs, {},
 *     Tabs.List(ui, tabs, { attrs: { "aria-label": "Project" } },
 *       ...sections.map(value => Tabs.Tab(ui, tabs, { slotProps: { value } }, value)),
 *       Tabs.Indicator(ui, tabs)),
 *     ...sections.map(value => Tabs.Panel(ui, tabs, { slotProps: { value } }, `The ${value} of the project.`))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Tabs = {
  /**
   * The `@ui-sdk/core` primitive behind the tabs: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: tabs,
  /**
   * Creates a tabs that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: <T extends string = string>(options: PrimitiveInit<TabsOptions<T>>) =>
    Effect.tap(makePrimitive<typeof tabs, T>(tabs, options), (handle) =>
      Effect.sync(() => {
        handle.instance.use(tabsIndicator)
      }),
    ),
  /**
   * Creates a tabs owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: <T extends string = string>(options: PrimitiveInit<TabsOptions<T>>) => {
    const handle = localPrimitive<typeof tabs, T>(tabs, options)
    handle.instance.use(tabsIndicator)
    return handle
  },
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  TabIcon: parts.TabIcon,
} as const

/**
 * The options of the `tabs` primitive from `@ui-sdk/core/tabs`, which
 * `Tabs.make` and `Tabs.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TabsOptions<T extends string = string> = SdkTabsOptions<T>
