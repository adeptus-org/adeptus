import { Context, Predicate } from "effect"
import type { Fiber } from "effect"

/** Local identity shared by a load and the readers following its replacements.
 * It carries no references to readers, scopes, data or completed outcomes. */
export const Producing = /*#__PURE__*/ Context.Reference<symbol | undefined>("adeptus/Loads/Producing", {
  defaultValue: () => undefined,
})

/** The fiber of the load the current fiber reads for, if it reads for one. */
export const Enclosing = /*#__PURE__*/ Context.Reference<Fiber.Fiber<unknown, unknown> | undefined>(
  "adeptus/Loads/Enclosing",
  { defaultValue: () => undefined },
)

/** Whether a router reads for a screen of its own: not a `get` in the app, nor a preload. */
export const ForScreen = /*#__PURE__*/ Context.Reference<boolean>("adeptus/Loads/ForScreen", {
  defaultValue: () => false,
})

const marker = Symbol("adeptus/Loads/Execution")
export const stamp = <A extends object>(value: A, execution: symbol | undefined) =>
  execution === undefined ? value : Object.defineProperty(value, marker, { value: execution })

export const executionOf = (value: object) =>
  Predicate.hasProperty(value, marker) && typeof value[marker] === "symbol" ? value[marker] : undefined
