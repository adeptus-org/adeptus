import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { Session } from "@adeptus/core"

/** Who is signed in to the demo: Alice or Bob. The app's session, which the router
 * follows (Session.fromRef) and the fake API reads as its cookie. */
export const DemoUser = Schema.Literals(["alice", "bob"])
export type DemoUser = typeof DemoUser.Type
export class SignedIn extends Context.Service<SignedIn, SubscriptionRef.SubscriptionRef<DemoUser>>()("demo/SignedIn") {
  static readonly layerAs = (user: DemoUser) => Layer.effect(SignedIn, SubscriptionRef.make<DemoUser>(user))
}

/** Who a cookie header says is signed in, the page's or a request's: Alice when it
 * says no one, or someone the demo does not know. */
export const userFromCookie = (cookie: string | null | undefined): DemoUser =>
  Option.getOrElse(
    Schema.decodeUnknownOption(DemoUser)(cookie?.match(/(?:^|; )demo-user=(\w+)/)?.[1]),
    () => "alice" as const,
  )

/** The app's session, which the router follows: its identity is who is signed in. */
export const SessionLive = Layer.effect(
  Session.SessionIdentity,
  Effect.map(SignedIn, (signedIn) => ({
    current: SubscriptionRef.get(signedIn),
    changes: SubscriptionRef.changes(signedIn),
  })),
)
