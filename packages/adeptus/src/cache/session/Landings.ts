import { Array as Arr, Boolean as Bool, Context, Effect, Layer, Option, Ref } from "effect"
import { cacheOwner, contractMismatch, fitting } from "../../core/cache/CacheKey"
import { transition } from "../../core/cache/CacheLookup"
import type { Landed, Landing } from "../../core/cache/CachePort"
import { spent } from "../../core/cache/CacheContract"
import { admission, expiryNames, landingTags } from "../../core/cache/Coherence"
import type { Lifetime, ReadOptions } from "../../core/cache/CacheContract"
import { Producing } from "../../core/loads/Execution"
import { policyFor } from "../../core/loads/Revalidation"
import { SessionEntries } from "./Entries"
import { entryOf, touchedSince } from "./State"
import type { Entry, Held } from "./State"
import { SessionStarts } from "./Starts"
import { SessionWrites } from "./Writes"

// What becomes of a load's answer, under its key's lock.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const writes = yield* SessionWrites
  const { state, now, peekEntry, answering, readsCurrent } = entries
  const { write, revoked, inputsOf } = writes
  const starts = yield* SessionStarts

  /** The contract its key is held under, if one is: the answer's owner and type must be its. */
  const checked = (name: string, options: ReadOptions, data: unknown): Effect.Effect<void> =>
    Option.match(Option.fromUndefinedOr(peekEntry(name).owner), {
      onNone: () => Effect.void,
      onSome: (owner) =>
        Bool.match(owner !== (options[cacheOwner] ?? options.schema?.ast), {
          onTrue: () => Effect.die(contractMismatch(name)),
          onFalse: () => fitting(name, peekEntry(name).schema, data),
        }),
    })

  /**
   * The first of these that applies. None says to load again.
   *
   * 1. Written since the load started, and what was written is still usable: that
   *    write is the latest word, and this answer is dropped.
   * 2. Made old while in flight (an `expire`, here or by another writer over the
   *    storage): loaded again, a few times.
   * 3. `no-store`: the answer is for the read that asked and nobody after it.
   * 4. Otherwise it is written, with the times its response allowed.
   */
  return Effect.fnUntraced(function* (
    name: string,
    options: ReadOptions,
    landing: Landing,
  ): Effect.fn.Return<Option.Option<Landed>> {
    const { data, from, retries, reads, said, inputs: observed } = landing
    const at = now()
    yield* checked(name, options, data)
    const tags = landingTags(options, landing)
    // Before memory is read: an expiry of this session's own after it is told by `touched`.
    const elsewhere = yield* starts.landing(name, tags, from)
    const current = yield* Ref.get(state)
    const entry = entryOf(current, name)
    const loadedEntry = (entry: Entry): Entry => ({
      ...entry,
      tags: new Set(tags),
      schema: Option.orElse(Option.fromNullishOr(options.schema), () => entry.schema),
    })
    const kept = (held: Held): Option.Option<Landed> => Option.some(answering(name, held))
    // Only the winning attempt owns these transitive observations. A newer
    // write that won the race keeps its own dependency graph.
    const committed = (held: Held): Option.Option<Landed> =>
      Option.match(Option.filter(Option.fromUndefinedOr(observed), Arr.isReadonlyArrayNonEmpty), {
        onNone: () => kept(held),
        onSome: (inputs) => Option.some({ ...answering(name, held), inputs }),
      })
    const writtenSince = touchedSince(current, [name], from)
    const latest = Option.filter(entry.held, (held) => writtenSince && held.usableUntil > at)

    // no-store, whatever happened meanwhile: neither held nor stored, and never kept.
    // A value written since is the app's, and stays (the first case).
    const forThisReadOnly = () =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const inputs = Arr.dedupe([...(observed ?? []), ...(yield* inputsOf(reads))])
          const revision = yield* revoked(name, reads, [], tags)
          return Option.some<Landed>({
            data,
            keep: false,
            storable: false,
            ...transition(revision),
            lifetime: spent,
            at: now(),
            builtFrom: [...reads.keys()],
            inputs,
          })
        }),
      )
    const execution = yield* Producing
    const validatedBy = options.force ? (yield* policyFor(name))?.validation : undefined
    const written = (lifetime: Lifetime) => {
      const freshUntil = at + lifetime.freshFor
      const usableUntil = at + (lifetime.usableFor ?? Number.POSITIVE_INFINITY)
      return Effect.map(
        write(name, data, freshUntil, usableUntil, loadedEntry, reads, {
          epochs: elsewhere.epochs,
          validatedBy,
          execution,
        }),
        (held) =>
          Option.map(committed(held), (answer) => ({
            ...answer,
            ...transition({ previous: held.previous, token: held.version }),
          })),
      )
    }

    const outdatedReads = reads.size > 0 && !(yield* readsCurrent(reads))
    const obsolete = outdatedReads || elsewhere.madeOld || touchedSince(current, [...expiryNames(name, tags)], from)
    return yield* Option.match(latest, {
      onSome: (held) => Effect.succeed(kept(held)),
      onNone: () =>
        Option.match(admission({ said, retries }, options.staleMillis, obsolete), {
          onNone: () => Effect.succeedNone,
          onSome: ({ storable, lifetime }) =>
            Bool.match(storable, { onTrue: () => written(lifetime), onFalse: forThisReadOnly }),
        }),
    })
  })
})

/** How a load's answer lands in one session's entries. */
export interface Landings {
  readonly commit: Effect.Success<typeof make>
}

export class SessionLandings
  extends /*#__PURE__*/ Context.Service<SessionLandings, Landings>()("adeptus/cache/SessionLandings") {}

export const layer = /*#__PURE__*/ Layer.effect(
  SessionLandings,
  /*#__PURE__*/ Effect.map(make, (commit) => ({ commit })),
)
