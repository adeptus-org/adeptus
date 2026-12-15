import { Context, type Stream, type SubscriptionRef } from "effect"
import { heldAfter } from "../../core/effect/refs"

/**
 * Who follows a service's ref, told to whoever keeps it up to date: a ref a service
 * hands out on demand (`RouterStatus.link(href)`) is kept, and kept up to date, only
 * while something on screen follows it. By default nobody is told: a ref a service
 * keeps for good needs no followers counted.
 */
export interface FollowersShape {
  /** `ref` is followed until `until` aborts. */
  readonly hold: <A>(ref: SubscriptionRef.SubscriptionRef<A>, until: AbortSignal) => void
}

export const Followers = /*#__PURE__*/ Context.Reference<FollowersShape>("adeptus/Followers", {
  defaultValue: () => ({ hold: () => undefined }),
})

/** Each value `ref` comes to hold after `now`, for a follower that lasts until `until`:
 * the ref's keeper is told it is followed for that long. */
export const followedAfter = <R, A>(
  services: Context.Context<R>,
  ref: SubscriptionRef.SubscriptionRef<A>,
  now: A,
  until: AbortSignal,
): Stream.Stream<A> => {
  Context.getOrElse(services, Followers, Followers.defaultValue).hold(ref, until)
  return heldAfter(ref, now)
}
