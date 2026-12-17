import { Boolean as Bool, Effect, HashMap, Layer, Ref, Schedule, Scope } from "effect"
import { DataKey } from "../../core/Ids"
import { emptyEntry } from "./State"
import { observing, retainedInputs, visibleReads } from "./Dependencies"
import { SessionEntries } from "./Entries"
import { SessionInputs } from "./Inputs"

// What one session forgets: every idle period, the entries nothing reads, loads, uses,
// shows or was built from lately, and the touches no read in flight can need. Over a
// private memory generation a reservation pins a revision independently of the bytes.

/** How long an entry nothing uses stays, unless the cache says otherwise. */
export const IDLE_MILLIS = 5 * 60 * 1_000

const start = /*#__PURE__*/ Effect.gen(function* () {
  const { state, now, access, readers, retained, locks } = yield* SessionEntries
  const { loads, retention } = yield* SessionInputs

  const collect = Effect.gen(function* () {
    const at = now()
    // Where the clock stood before the checks below. They yield, so a read, a load or
    // a write may start after them: its clock is at least this one, and every touch
    // it may need (later than its start) is later than this, so it is kept.
    const watermark = (yield* Ref.get(state)).clock
    const busy = new Set(yield* locks.held)
    const canForgetTouches = readers.size === 0 && loads().size() === 0 && busy.size === 0
    // An entry stays while something of it is going on, it was used lately, or a
    // consumer still shows it.
    const stays = (key: string, active: ReadonlySet<string>) =>
      readers.has(key) ||
      busy.has(key) ||
      loads().loading(DataKey.make(key)) ||
      at - (access.get(key) ?? 0) < retention.idleMillis ||
      retained(key) ||
      active.has(key)

    const kept = yield* Ref.updateAndGet(state, (s) => {
      const active = retainedInputs(s, retained)
      const live = new Set([...s.entries].filter(([key]) => stays(key, active)).map(([key]) => key))
      for (const key of live) {
        for (const dep of visibleReads(s, key, active).keys()) live.add(dep)
      }
      const pinned = HashMap.filter(s.entries, (entry) => !!entry.reservations)
      let entries = HashMap.filter(s.entries, (_, key) => live.has(key))
      for (const [key, entry] of pinned) {
        if (!live.has(key))
          entries = HashMap.set(entries, key, {
            ...emptyEntry,
            revision: entry.revision,
            reservations: entry.reservations,
          })
      }
      const observed = (_: unknown, key: string) => live.has(key) && observing(s, key, active)
      return {
        ...s,
        entries,
        queryFamilies: HashMap.filter(s.queryFamilies, observed),
        builtFrom: HashMap.filter(s.builtFrom, observed),
        touched: Bool.match(canForgetTouches && !HashMap.size(pinned), {
          onTrue: () => HashMap.filter(s.touched, (touchedAt) => touchedAt > watermark),
          onFalse: () => s.touched,
        }),
      }
    })
    for (const key of [...access.keys()].filter((key) => !HashMap.has(kept.entries, key) && !busy.has(key)))
      access.delete(key)
  })
  yield* Effect.forkIn(Effect.schedule(collect, Schedule.spaced(retention.idleMillis)), yield* Scope.Scope)
})

/** The collector of one session, running until its Scope closes. */
export const layer = /*#__PURE__*/ Layer.effectDiscard(start)
