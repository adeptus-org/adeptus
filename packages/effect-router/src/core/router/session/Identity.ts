import { Context, Layer, MutableRef } from "effect"

// Whose data the router draws now: the app's session, as the router last followed it.

export class SessionNow extends Context.Service<SessionNow, {
  readonly identity: MutableRef.MutableRef<string>
}>()("effect-router/router/SessionNow") {}

export const layer = (identity: string) => Layer.sync(SessionNow, () => ({ identity: MutableRef.make(identity) }))
