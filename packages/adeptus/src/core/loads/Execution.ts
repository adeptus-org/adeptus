import { Context, Predicate } from "effect"

/** Local identity shared by a load and the readers following its replacements.
 * It carries no references to readers, scopes, data or completed outcomes. */
export const Producing = /*#__PURE__*/ Context.Reference<symbol | undefined>("adeptus/Loads/Producing", {
  defaultValue: () => undefined,
})

const marker = Symbol("adeptus/Loads/Execution")
export const stamp = <A extends object>(value: A, execution: symbol | undefined) =>
  execution === undefined ? value : Object.defineProperty(value, marker, { value: execution })

export const executionOf = (value: object) =>
  Predicate.hasProperty(value, marker) && typeof value[marker] === "symbol" ? value[marker] : undefined
