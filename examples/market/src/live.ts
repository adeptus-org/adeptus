import { Context, Effect, Layer, SubscriptionRef } from "effect"
import type { MarketError, Tick } from "./market"

/** How many trades the live table keeps, newest first. */
export const keptTrades = 12

export type LivePhase = "connecting" | "live" | "failed" | "paused"

/** What the live view shows: the session that is (or was) open, its trades and why it ended. */
export interface LiveState {
  /** Each Reconnect opens a new session. A stream only writes into its own. */
  readonly session: number
  readonly phase: LivePhase
  readonly ticks: ReadonlyArray<Tick>
  readonly count: number
  readonly problem: string
}

const opened = (session: number): LiveState => ({ session, phase: "connecting", ticks: [], count: 0, problem: "" })

/** The live view's session, held by the page while it is on screen. The element that
 * shows it runs the market's stream and records each trade here. */
export class LiveFeed extends Context.Service<
  LiveFeed,
  {
    readonly state: SubscriptionRef.SubscriptionRef<LiveState>
    readonly record: (session: number, tick: Tick) => Effect.Effect<void>
    readonly fail: (session: number, error: MarketError) => Effect.Effect<void>
    readonly stop: Effect.Effect<void>
    readonly reconnect: Effect.Effect<void>
  }
>()("public-demo/LiveFeed") {
  static readonly layer = Layer.effect(
    LiveFeed,
    Effect.gen(function* () {
      const state = yield* SubscriptionRef.make(opened(0))
      const inSession = (session: number, change: (current: LiveState) => LiveState) =>
        SubscriptionRef.update(state, (current) => (current.session === session ? change(current) : current))
      return LiveFeed.of({
        state,
        record: (session, tick) =>
          inSession(session, (current): LiveState => ({
            ...current,
            phase: "live",
            ticks: [tick, ...current.ticks].slice(0, keptTrades),
            count: current.count + 1,
          })),
        fail: (session, error) =>
          inSession(session, (current): LiveState => ({ ...current, phase: "failed", problem: error.message })),
        stop: SubscriptionRef.update(state, (current): LiveState => ({ ...current, phase: "paused" })),
        reconnect: SubscriptionRef.update(state, (current) => opened(current.session + 1)),
      })
    }),
  )
}

/** Whether the session's stream should be running. */
export const running = (state: LiveState) => state.phase === "connecting" || state.phase === "live"
