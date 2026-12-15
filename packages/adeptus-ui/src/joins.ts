import type { Primitive } from "@ui-sdk/core"
import type { PrimitiveParts } from "./handle"

/**
 * The SDK links a control to the one it belongs to, such as a checkbox to its group or a
 * menu to its menubar, through an option its adapters fill in from their framework's
 * context: a function that returns the other control's api. A template has no context, so
 * a control is given the other's handle and reads its api from there.
 */
export const apiOf = <P extends Primitive>(parts: PrimitiveParts<P>) => (): ReturnType<P>["api"] => parts.instance.api
