import { Effect, MutableRef, Option, PubSub } from "effect"
import type { ExpiredBefore, Following } from "../resources/Following"
import type { Generation } from "../session/Generations"
import type { Found } from "../screen/State"

// What of a navigation's destination was made old while it was being decided: each
// read received at the turn it was received, and those made old after that and not yet
// shown, loaded again past HTTP caches once it shows them.

export const make = (deps: {
  readonly following: Pick<Following, "listenBeforeCommit" | "refreshBehind" | "turn">
  readonly generation: () => Generation
  /** The levels of the destination. */
  readonly branch: ReadonlyArray<Found>
}) => {
  const received = new Map<string, number>()
  const expired = new Set<string>()
  const heard = (events: ReadonlyArray<ExpiredBefore>) => Effect.sync(() => {
    for (const { keys, turn, shown } of events) {
      for (const key of keys) {
        const showing = deps.branch.some((at) => shown.some((part) => part.params === at.params && part.keys.has(key)))
        if ((received.get(key) ?? turn) < turn && !showing) expired.add(key)
      }
    }
  })
  const drain = (expiries: PubSub.Subscription<ExpiredBefore>) =>
    Effect.flatMap(PubSub.takeUpTo(expiries, Number.MAX_SAFE_INTEGER), heard)
  // The keys made old while some scope of this navigation listens; what one heard is
  // taken in before it stops listening.
  const listening = MutableRef.make(Option.none<PubSub.Subscription<ExpiredBefore>>())

  /** A read of the destination received now. */
  const receive = (key: string): void => {
    received.set(key, deps.following.turn())
  }

  /** Listens while the scope lasts. Each batch is judged against the screen as it was
   * when it was heard. */
  const listen = () =>
    Effect.flatMap(deps.following.listenBeforeCommit, (expiries) =>
      Effect.acquireRelease(
        Effect.sync(() => MutableRef.set(listening, Option.some(expiries))),
        () => Effect.andThen(drain(expiries), Effect.sync(() => MutableRef.set(listening, Option.none()))),
      ))

  /** Once the destination shows: what was made old meanwhile is loaded again behind it. */
  const catchExpired: Effect.Effect<void> = Effect.andThen(
    Effect.suspend(() => Option.match(MutableRef.get(listening), { onNone: () => Effect.void, onSome: drain })),
    Effect.suspend(() => {
      if (!expired.size) return Effect.void
      const stale = new Set(expired)
      expired.clear()
      return Effect.asVoid(Effect.forkIn(deps.following.refreshBehind(stale, true), deps.generation().scope))
    }),
  )

  return { receive, listen, catchExpired }
}

export type Expiries = ReturnType<typeof make>
