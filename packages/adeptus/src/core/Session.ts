/**
 * Whose data the router holds: the session's identity, a service the app gives the
 * router (`SessionIdentity`), and its Layers: `anonymous`, `fixed` and `fromRef`.
 *
 * @since 0.1.0
 * @category Session
 */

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
 *
 * @since 0.1.0
 * @category Session
 */
export const Identity = Schema.String
export type Identity = typeof Identity.Type

/**
 * The identity now, and every change of it: a service the router asks the app for,
 * as it asks for its history and its store. It is read once, as the router is built,
 * and followed from then on: given to the router's Layer, never beside it. An app
 * with no session says so with `anonymous`; `start` does it for one that gives none.
 *
 * @since 0.1.0
 * @category Session
 */
export class SessionIdentity
  extends /*#__PURE__*/ Context.Service<
    SessionIdentity,
    {
      readonly current: Effect.Effect<Identity>
      readonly changes: Stream.Stream<Identity>
    }
  >()("adeptus/SessionIdentity") {}

/** What a session's identity is: the service's own shape, derived from it.
 *
 * @since 0.1.0
 * @category Session
 */
export type SessionIdentityShape = typeof SessionIdentity.Service

/** The session's identity from a `SubscriptionRef` the app's session writes.
 *
 * @since 0.1.0
 * @category Session
 */
export const fromRef = (ref: SubscriptionRef.SubscriptionRef<Identity>): Layer.Layer<SessionIdentity> =>
  Layer.succeed(SessionIdentity, { current: SubscriptionRef.get(ref), changes: SubscriptionRef.changes(ref) })

/** One identity for the whole run: a server's request, say.
 *
 * @since 0.1.0
 * @category Session
 */
export const fixed = (identity: Identity): Layer.Layer<SessionIdentity> =>
  Layer.succeed(SessionIdentity, { current: Effect.succeed(identity), changes: Stream.empty })

/** No session: one identity (""), which never changes.
 *
 * @since 0.1.0
 * @category Session
 */
export const anonymous: Layer.Layer<SessionIdentity> = fixed("")
