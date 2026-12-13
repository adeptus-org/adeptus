import { Effect, Option } from "effect"
import type { Lifetime, StoreShape } from "../../src/core/store/Store"

/** The time a key's value has left, as memory holds it: None when it holds nothing it
 * may draw. */
export const lifetimeOf = (store: StoreShape, key: string): Effect.Effect<Option.Option<Lifetime>> =>
  Effect.sync(() => Option.map(store.peek(key), (held) => held.lifetime))
