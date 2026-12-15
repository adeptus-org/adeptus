import type { Primitive } from "@ui-sdk/core"
import type { menu } from "@ui-sdk/core/menu"
import type { toolbar } from "@ui-sdk/core/toolbar"
import type { PrimitiveParts } from "./handle"

/**
 * The SDK links a control to the one it belongs to, such as a checkbox to its group or a
 * menu to its menubar, through an option its adapters fill in from their framework's
 * context: a function that returns the other control's api. A template has no context, so
 * a control is given the other's handle and reads its api from there.
 */
export const apiOf =
  <P extends Primitive>(parts: PrimitiveParts<P>) =>
  (): ReturnType<P>["api"] =>
    parts.instance.api

/**
 * A control in a toolbar, such as a toggle, joins the toolbar's tab stop and arrow keys
 * through the toolbar's roving scope, which the SDK's adapters read from context.
 */
export const scopeOf = (parts: PrimitiveParts<typeof toolbar>) => () => parts.instance.api.internal.scope

/**
 * A submenu names its parent menu by the parent's api itself, which the SDK reads once, as
 * the submenu starts. Reading it wakes a parent that has not started yet.
 */
export const parentOf = (parts: PrimitiveParts<typeof menu>) => parts.instance.api
