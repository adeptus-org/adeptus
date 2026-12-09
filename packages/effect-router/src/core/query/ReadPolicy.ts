import { Context } from "effect"
import { constVoid } from "effect/Function"

/** Records a no-store response in the scope making the read, including a fetch that later fails. */
export const OnNoStore = Context.Reference<() => void>("effect-router/OnNoStore", {
  defaultValue: () => constVoid,
})
