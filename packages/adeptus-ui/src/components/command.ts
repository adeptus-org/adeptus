import type { TemplateNode } from "@adeptus/core/renderer/template"
import { command, type CommandOptions as SdkCommandOptions } from "@ui-sdk/core/command"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Command.make` returns. Parts take it, or a `Command.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CommandHandle = PrimitiveHandle<typeof command>

const commandParts = createParts(command, {
  root: "div",
  input: "input",
  list: "div",
  item: "div",
  "item-text": "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  page: "div",
  shortcut: "span",
})

// The SDK registers group labels on mount, after the first draw. Read the
// current template instead, including labels that inherited their group ID.
const labelOf = (children: ReadonlyArray<TemplateNode<unknown, unknown>>): string | undefined => {
  for (const child of children) {
    if (child._tag !== "Element" && child._tag !== "Fragment") continue
    if (child._tag === "Element") {
      const slot = child.attrs["data-slot"]
      if (slot === "command-group" || slot === "command" || slot === "command-item") continue
      if (slot === "command-group-label" && typeof child.attrs.id === "string") return child.attrs.id
    }
    const label = labelOf(child.children)
    if (label) return label
  }
  return undefined
}

const Group: typeof commandParts.Group = (ui, handle, options, ...children) => {
  const group = commandParts.Group(ui, handle, options, ...children)
  if (group.attrs["aria-labelledby"] !== undefined || group.attrs["aria-label"]) return group
  const label = labelOf(group.children)
  return label ? { ...group, attrs: { ...group.attrs, "aria-labelledby": label } } : group
}

/**
 * A command palette: a search input over a list of commands.
 *
 * Follows the WAI-ARIA combobox pattern from `@ui-sdk/core`: `Input` has `role="combobox"`,
 * stays expanded and controls `List`, a `listbox` of `Item` options. The search text filters
 * the items, each `Page` is a nested set of commands, and `onAction` runs the chosen one. It
 * has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Command } from "@adeptus/ui/command"
 *
 * const actions = ["New file", "Open recent", "Settings"]
 *
 * export const Palette = Page.component({
 *   state: () => ({ query: "", palette: Command.local({ id: "palette" }) }),
 * }, (_, __, ui) => {
 *   const { query, palette } = ui.state.value
 *   return palette.render({
 *     query,
 *     onQueryChange: next => ui.state.update(s => ({ ...s, query: next })),
 *   }, () => Command.Root(ui, palette, {},
 *     Command.Input(ui, palette, { attrs: { placeholder: "Search commands" } }),
 *     Command.List(ui, palette, {},
 *       ...actions.map(name => Command.Item(ui, palette, { slotProps: { value: name } }, name))),
 *     Command.Empty(ui, palette, {}, "No commands match.")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Command = {
  /**
   * The `@ui-sdk/core` primitive behind the command palette: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: command,
  /**
   * Creates a command palette that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<CommandOptions>) => makePrimitive(command, options),
  /**
   * Creates a command palette owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<CommandOptions>) => localPrimitive(command, options),
  ...commandParts,
  Group,
} as const

/**
 * The options of the `command` primitive from `@ui-sdk/core/command`, which
 * `Command.make` and `Command.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CommandOptions = SdkCommandOptions
