import { Array as Arr, Context, Effect, Option } from "effect"
import { Loads, type LoadSession } from "../../loads/Loads"
import { batch, ForceInput } from "../../store/Batch"
import { JournalWriter } from "../../journal/Writer"
import type { Batch } from "../../journal/Operations"
import { matchOf, type Mounted } from "../screen/Matches"
import type { During } from "../../journal/RefreshOperations"
import type { DataKey, MatchId } from "../../Ids"
import * as Wiring from "../../effect/Wiring"

// The refreshes under way: cache notifications and direct reads can both rebind a
// resource while its page is being refreshed, and those jobs belong to the same
// request as the page.

export interface Refresh {
  /** The parts of the screen the refresh is for, by the match each was mounted for. */
  readonly parts: ReadonlySet<MatchId>
  readonly read: RefreshRead
  readonly force: boolean
}

export interface RefreshRead {
  readonly read: <A, E, R>(key: DataKey, job: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  readonly during: During
  readonly current: (key: DataKey) => boolean
  readonly supersede: (includes: (key: string) => boolean) => void
}

/** One write, possibly seen by several routers. Only the owner refreshes
 * its entire screen. All observers share the Store's batch. */
export class ScreenRefresh {
  readonly reads: ReturnType<typeof batch>
  constructor(
    readonly owner: symbol,
    session: LoadSession,
  ) {
    this.reads = batch(session)
  }
}

/** Jobs can outlive the initiating fiber. Keep their journal and draw
 * permissions together, leaving all result sharing to the Store. */
export const make = /*#__PURE__*/ Effect.gen(function* () {
  const refreshes = new Set<Refresh>()
  const during = (refresh: Refresh, includes: (key: string) => boolean) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        for (const earlier of refreshes) earlier.read.supersede(includes)
        refreshes.add(refresh)
      }),
      () => Effect.sync(() => void refreshes.delete(refresh)),
    )
  const latestFor = (part: Mounted): Option.Option<Refresh> =>
    Arr.findLast(Array.from(refreshes), (one) => one.parts.has(matchOf(part)))

  const loads = yield* Loads
  const { operations } = yield* JournalWriter
  const start = Effect.fnUntraced(function* (
    events: Batch,
    inputs = false,
    origin?: ScreenRefresh,
  ): Effect.fn.Return<RefreshRead> {
    const reads = origin?.reads ?? batch(loads.current())
    const targets = new Set(events.flatMap((event) => event.keys))
    const force = (key: DataKey) => inputs || (origin !== undefined && targets.has(key))
    const during = yield* operations.refresh(events)
    const active = new Set<DataKey>()
    const superseded = new Set<DataKey>()
    return {
      read: <A, E, R>(key: DataKey, job: Effect.Effect<A, E, R>) =>
        Effect.suspend(() => {
          active.add(key)
          return job.pipe(reads, Effect.provideService(ForceInput, force))
        }),
      during,
      current: (key: DataKey) => !superseded.has(key),
      supersede: (includes: (key: string) => boolean) => {
        for (const key of active) if (includes(key)) superseded.add(key)
      },
    }
  })
  return { during, latestFor, start }
})
export type Refreshes = Effect.Success<typeof make>

/** The refreshes of the screen under way, shared by what binds a resource again and
 * what refreshes it. */
export class RefreshesUnderway
  extends /*#__PURE__*/ Context.Service<RefreshesUnderway, Refreshes>()("adeptus/router/RefreshesUnderway") {}

export const piece = /*#__PURE__*/ Wiring.piece(RefreshesUnderway, make)
