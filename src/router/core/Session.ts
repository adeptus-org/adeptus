import { Context, Effect, Layer, Schema, Stream, SubscriptionRef } from "effect"

/**
 * Who the session is, as the app's own session says: an opaque identity (a user's id,
 * with its tenant, say) that the router observes, and never declares. When it
 * changes (Bob signs in where Alice was, on the same page), the router stops showing
 * what was Alice's at once: it moves its store to Bob's (memory emptied, loads under
 * way interrupted, storage and versions of his own), drops a history entry's
 * snapshot taken for another identity, ships it with a server's render and adopts
 * a render only for its own, and draws the current address again for Bob.
 *
 * Credentials never go here, nor in a query's arguments: this names whose data it is.
 */
export const Identity = Schema.String
export type Identity = typeof Identity.Type

/** The identity now, and every change of it. */
export interface SessionIdentityShape {
  readonly current: Effect.Effect<Identity>
  readonly changes: Stream.Stream<Identity>
}

/** No sessions: one identity (""), which never changes. The default. */
const anonymous: SessionIdentityShape = { current: Effect.succeed(""), changes: Stream.empty }

export const SessionIdentity = Context.Reference<SessionIdentityShape>("effect-router/SessionIdentity", {
  defaultValue: () => anonymous,
})

/** The session's identity from a `SubscriptionRef` the app's session writes. */
export const fromRef = (ref: SubscriptionRef.SubscriptionRef<Identity>): Layer.Layer<never> =>
  Layer.succeed(SessionIdentity, { current: SubscriptionRef.get(ref), changes: SubscriptionRef.changes(ref) })

/** One identity for the whole run: a server's request, say. */
export const fixed = (identity: Identity): Layer.Layer<never> =>
  Layer.succeed(SessionIdentity, { current: Effect.succeed(identity), changes: Stream.empty })
