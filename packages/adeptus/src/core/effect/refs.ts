import { Stream, SubscriptionRef } from "effect"

/** Each value a ref comes to hold after `now`, which whoever listens already has: the
 * ref's own stream starts with what it holds, and that one is not said twice. */
export const heldAfter = <A>(ref: SubscriptionRef.SubscriptionRef<A>, now: A): Stream.Stream<A> =>
  SubscriptionRef.changes(ref).pipe(Stream.prepend([now]), Stream.changes, Stream.drop(1))
