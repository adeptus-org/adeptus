import { Array as Arr, Boolean as Bool, Context, Effect, Layer, Option, Ref, Result } from "effect"
import { cacheOwner, contractMismatch, fitting } from "../../core/cache/CacheKey"
import { transition } from "../../core/cache/CacheLookup"
import type { Landed, Landing } from "../../core/cache/CachePort"
import { spent } from "../../core/cache/CacheContract"
import { admission, expiryNames, landingTags } from "../../core/cache/Coherence"
import type { ReadOptions } from "../../core/cache/CacheContract"
import { Producing } from "../../core/loads/Execution"
import { policyFor } from "../../core/loads/Revalidation"
import { SessionEntries } from "./Entries"
import { entryOf, touchedSince } from "./State"
import type { Entry, Held } from "./State"
import { SessionLookups } from "./Lookups"
import { SessionStarts } from "./Starts"
import { SessionWrites } from "./Writes"

// What becomes of a load's answer, under its key's lock.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const writes = yield* SessionWrites
  const { state, now, peekEntry, answering, readsCurrent } = entries
  const { write, revoked, inputsOf } = writes
  const starts = yield* SessionStarts
  const { winner } = yield* SessionLookups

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
    const elsewhere = yield* starts.landing(name, tags, from, reads)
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

    // A storage failure cannot be resolved by running the loader again.
    const unkept = (): Landed => ({
      data,
      version: elsewhere.version ?? "",
      keep: false,
      storable: false,
      lifetime: spent,
      at: now(),
      builtFrom: [...reads.keys()],
      inputs: observed ?? [...reads.keys()],
    })
    // A conflict during encoding has the same retry budget as one during the load.
    // Once spent, the response can serve this reader without changing the winner.
    const conflict = Effect.gen(function* () {
      if (elsewhere.version !== undefined && !Option.exists(said, (policy) => !policy.keep)) {
        const concurrent = yield* winner(name, options, from, elsewhere.version)
        if (Option.isSome(concurrent)) return kept(concurrent.value)
      }
      return Option.map(admission({ said, retries }, options.staleMillis, true), unkept)
    })

    // A private response can revoke only the revision it observed.
    const forThisReadOnly = Effect.gen(function* () {
      const inputs = Arr.dedupe([...(observed ?? []), ...(yield* inputsOf(reads))])
      const revokedResult = yield* Effect.result(revoked(name, reads, [], tags, elsewhere.ifCurrent))
      if (Result.isFailure(revokedResult)) return Option.some(unkept())
      const revision = revokedResult.success
      if (Option.isNone(revision)) return yield* conflict
      return Option.some<Landed>({
        data,
        keep: false,
        storable: false,
        ...transition(revision.value),
        lifetime: spent,
        at: now(),
        builtFrom: [...reads.keys()],
        inputs,
      })
    })
    const execution = yield* Producing
    const validatedBy = options.force ? (yield* policyFor(name))?.validation : undefined
    const outdatedReads = reads.size > 0 && !(yield* readsCurrent(reads))
    const obsolete = outdatedReads || elsewhere.madeOld || touchedSince(current, [...expiryNames(name, tags)], from)
    if (Option.isSome(latest)) return kept(latest.value)
    if (obsolete) return yield* conflict
    const accepted = admission({ said, retries }, options.staleMillis, false)
    if (Option.isNone(accepted)) return Option.none()
    if (!accepted.value.storable) return yield* forThisReadOnly
    const { lifetime } = accepted.value
    const written = yield* Effect.result(
      write(
        name,
        data,
        at + lifetime.freshFor,
        at + (lifetime.usableFor ?? Number.POSITIVE_INFINITY),
        loadedEntry,
        reads,
        {
          epochs: elsewhere.epochs,
          ifCurrent: elsewhere.ifCurrent,
          validatedBy,
          execution,
        },
      ),
    )
    if (Result.isFailure(written)) return Option.some(unkept())
    const published = written.success
    if (Option.isNone(published)) return yield* conflict
    const held = published.value
    return Option.map(committed(held), (answer) => ({
      ...answer,
      ...transition({ previous: held.previous, token: held.version }),
    }))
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
