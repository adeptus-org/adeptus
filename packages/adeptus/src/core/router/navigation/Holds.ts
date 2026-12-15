import { Effect, Option } from "effect"
import type { NavigationId } from "../../Ids"
import type { Screens } from "../screen/Screens"

// What a navigation holds of the state while it is decided: its pending and its origin.

/** What a navigation's pending or origin is once this navigation lets go of its own. */
export const others = <A extends { readonly id: NavigationId }>(held: A | null, id: NavigationId): A | null =>
  Option.getOrNull(Option.filter(Option.fromNullOr(held), (held) => held.id !== id))

/** A navigation that will never be drawn lets go of its pending and its origin. */
export const release =
  (publishWith: Screens["publishWith"]) =>
  (id: NavigationId): Effect.Effect<void> =>
    publishWith(({ pending, origin }) =>
      Option.map(
        Option.liftPredicate({ pending, origin }, (held) => held.pending?.id === id || held.origin?.id === id),
        (held) => ({ pending: others(held.pending, id), origin: others(held.origin, id) }),
      ),
    )
