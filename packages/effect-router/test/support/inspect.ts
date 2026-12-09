import { Context, Effect, Option } from "effect"
import * as Memory from "../../src/cache/Memory"
import { Cache } from "../../src/core/cache/Cache"
import * as Store from "../../src/core/store/Store"

/** What a key's value was built from, as a store over the memory cache holds it:
 * inspected on the concrete cache, since the port does not tell it. */
export const dependenciesOf = (store: Store.StoreShape, key: string): Effect.Effect<ReadonlyArray<string>> =>
  Option.match(Memory.inspection(Context.get(Store.context(store), Cache)), {
    onNone: () => Effect.die(new Error("Only a store over the memory cache can be inspected")),
    onSome: (inspected) => inspected.dependencies(key),
  })
