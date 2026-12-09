import { Effect, Option } from "effect"
import * as Memory from "../../src/core/store/Memory"

/** What a key's value was built from, as a memory store holds it: inspected on the
 * concrete cache, since the port does not tell it. */
export const dependenciesOf = (store: object, key: string): Effect.Effect<ReadonlyArray<string>> =>
  Option.match(Memory.inspection(store), {
    onNone: () => Effect.die(new Error("Only a store over the memory cache can be inspected")),
    onSome: (inspected) => inspected.dependencies(key),
  })
