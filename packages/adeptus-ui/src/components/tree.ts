import { tree, type TreeMode, type TreeOptions as SdkTreeOptions } from "@ui-sdk/core/tree"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Tree.make` returns. Parts take it, or a `Tree.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TreeHandle = PrimitiveHandle<typeof tree>

const treeParts = createParts(tree, {
  root: "div",
  item: "div",
  label: "label",
  indicator: "span",
  checkbox: "div",
  group: "div",
})

/**
 * A tree of items that expand, collapse, select and check.
 *
 * Follows the WAI-ARIA tree view pattern from `@ui-sdk/core`: `Root` has `role="tree"`, each
 * `Item` is a `treeitem` labelled by its `Label`, and `Group` holds an item's children. Pass
 * the item's `value` to its parts, and its parent's value as `parent` to a nested item. It has
 * no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Tree } from "@adeptus/ui/tree"
 *
 * export const Files = Page.component({
 *   state: () => ({ files: Tree.local({ id: "files" }) }),
 * }, (_, __, ui) => {
 *   const { files } = ui.state.value
 *   return files.render({}, () => Tree.Root(ui, files, { attrs: { "aria-label": "Files" } },
 *     Tree.Item(ui, files, { slotProps: { value: "src" } },
 *       Tree.Label(ui, files, { slotProps: { value: "src" } }, "src"),
 *       Tree.Group(ui, files, { slotProps: { value: "src" } },
 *         Tree.Item(ui, files, { slotProps: { value: "src/app.ts", parent: "src" } },
 *           Tree.Label(ui, files, { slotProps: { value: "src/app.ts" } }, "app.ts"))))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Tree = {
  /**
   * The `@ui-sdk/core` primitive behind the tree: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: tree,
  /**
   * Creates a tree that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TreeOptions>) => makePrimitive(tree, options),
  /**
   * Creates a tree owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TreeOptions>) => localPrimitive(tree, options),
  ...treeParts,
} as const

/**
 * The options of the `tree` primitive from `@ui-sdk/core/tree`, which
 * `Tree.make` and `Tree.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TreeOptions<Mode extends TreeMode = TreeMode> = SdkTreeOptions<Mode>
