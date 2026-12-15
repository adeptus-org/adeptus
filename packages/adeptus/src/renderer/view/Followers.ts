import { Context, Equal, Option, SubscriptionRef } from "effect"
import type { Stream } from "effect"
import { heldAfter } from "../../core/effect/refs"

/**
 * Who follows a service's ref, told to whoever keeps it up to date: a ref a service
 * hands out on demand (`RouterStatus.link(href)`) is kept, and kept up to date, only
 * while something on screen follows it. By default nobody is told: a ref a service
 * keeps for good needs no followers counted.
 */
export interface FollowersShape {
  /** `ref` is followed until `until` aborts. A keeper that sets `ref` itself, says so
   * to `told.changed` in the same step each time it does, and calls `told.settle` once
   * that step is done, returns true: the follower hears it with no fiber between. Any
   * other keeper returns false. */
  readonly hold: <A>(ref: SubscriptionRef.SubscriptionRef<A>, until: AbortSignal, told?: Told) => boolean
}

/** How a keeper tells a follower: each change, and once a step of changes is done. */
export interface Told {
  readonly changed: () => void
  readonly settle: () => void
}

export const Followers = /*#__PURE__*/ Context.Reference<FollowersShape>("adeptus/Followers", {
  defaultValue: () => ({ hold: () => false }),
})

/**
 * Follows the values `ref` comes to hold after `now`, until `until` aborts. A ref the
 * router keeps (its status) is told to `told` in the step that sets it, and `settle`
 * runs once the router's step is done: what follows its status is drawn with the
 * screen, before the navigation that moved it resolves. Any other ref is followed from
 * its changes on a fiber: that stream is returned, for the follower to run.
 */
export const followAfter = <R, A>(
  services: Context.Context<R>,
  ref: SubscriptionRef.SubscriptionRef<A>,
  now: A,
  until: AbortSignal,
  told: (value: A) => void,
  settle: () => void = () => undefined,
): Option.Option<Stream.Stream<A>> => {
  let last = now
  const tell = () => {
    if (until.aborted) return
    const value = SubscriptionRef.getUnsafe(ref)
    if (Equal.equals(value, last)) return
    last = value
    told(value)
  }
  if (!Context.getOrElse(services, Followers, Followers.defaultValue).hold(ref, until, { changed: tell, settle })) {
    return Option.some(heldAfter(ref, now))
  }
  // Set since `now` was read: told at once, as the next value would be.
  tell()
  return Option.none()
}
