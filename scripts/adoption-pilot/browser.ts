import { Layer, type SubscriptionRef } from "effect"
import { Session } from "effect-router"
import { start } from "effect-router/web"
import { app, browserReads } from "./account.ts"

/** The host's login code updates this reference when the signed-in account changes. */
export function mountAccount(identity: SubscriptionRef.SubscriptionRef<string>) {
  return start(app, { root: "#view", hydrate: true, provide: Layer.merge(browserReads, Session.fromRef(identity)) })
}
