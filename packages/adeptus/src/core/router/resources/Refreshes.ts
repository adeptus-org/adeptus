import { Context, Effect } from "effect"
import { loadingSince, renewedSince } from "../../cache/Invalidation"
import { Loads } from "../../loads/Loads"
import { revalidation } from "../../loads/Revalidation"
import { JournalWriter } from "../../journal/Writer"
import type { Batch } from "../../journal/Operations"
import type { During } from "../../journal/RefreshOperations"
import * as Wiring from "../../effect/Wiring"

/** Rebinding inherits the policy of the answer being drawn. A concurrent
 * Store.set or optimistic edit has its own fiber and never borrows it. */
export const Rebinding = /*#__PURE__*/ Context.Reference<
  { readonly read: RefreshRead; readonly force: boolean } | undefined
>("adeptus/router/Rebinding", { defaultValue: () => undefined })

export interface RefreshRead {
  readonly read: <A, E, R>(job: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly during: During
}

/** One write, possibly seen by several routers. Only the owner refreshes
 * its entire screen. Observers share the same write boundary. */
export class ScreenRefresh {
  constructor(
    readonly owner: symbol,
    readonly reads: ReturnType<typeof revalidation>,
  ) {}
}

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const loads = yield* Loads
  const { operations } = yield* JournalWriter
  const start = Effect.fnUntraced(function* (
    events: Batch,
    inputs: boolean = false,
    origin?: ScreenRefresh,
  ): Effect.fn.Return<RefreshRead> {
    const policy = origin?.reads ?? revalidation(loads.current())
    const targets = new Set(events.flatMap((event) => event.keys))
    const reads = origin ? policy(inputs, targets) : policy(inputs, targets, renewedSince(events), loadingSince(events))
    const during = yield* operations.refresh(events)
    return { read: reads, during }
  })
  const origin = (owner: symbol, roots: ReadonlyArray<string>) =>
    new ScreenRefresh(owner, revalidation(loads.current(), new Set(roots)))
  return { start, origin }
})
export type Refreshes = Effect.Success<typeof make>

/** Creates a policy and a journal operation for a single refresh. */
export class RefreshPolicy
  extends /*#__PURE__*/ Context.Service<RefreshPolicy, Refreshes>()("adeptus/router/RefreshPolicy") {}

export const piece = /*#__PURE__*/ Wiring.piece(RefreshPolicy, make)
