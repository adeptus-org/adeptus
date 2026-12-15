import { Array as Arr, Boolean as Bool, Context, Effect, Layer, Match, Option, Ref } from "effect"
import { cacheOwner, contractMismatch } from "../../core/cache/CacheKey"
import { revocation } from "../../core/cache/CacheLookup"
import type { Landed, Landing } from "../../core/cache/CachePort"
import { spent } from "../../core/cache/CacheContract"
import type { ReadOptions } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { fitting } from "./Held"
import { entryOf, touchedSince } from "./State"
import type { Entry, Held } from "./State"
import { SessionStarts } from "./Starts"
import { SessionWrites } from "./Writes"

// What becomes of a load's answer, under its key's lock.

/** How many times a load made old in flight starts again before it settles for its answer. */
export const MAX_RELOADS = 3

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
   * 2. `no-store`: the answer is for the read that asked and nobody after it.
   * 3. Made old while in flight (an `expire`, here or by another writer over the
   *    storage): loaded again, a few times.
   * 4. Otherwise it is written, with the times its response allowed.
   */
  return Effect.fnUntraced(function* (
    name: string,
    options: ReadOptions,
    { data, from, retries, reads, said, inputs: observed }: Landing,
  ): Effect.fn.Return<Option.Option<Landed>> {
    const at = now()
    yield* checked(name, options, data)
    const tags = options.tags?.(data) ?? []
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
            ...revocation(revision),
            lifetime: spent,
            at: now(),
            builtFrom: [...reads.keys()],
            inputs,
          })
        }),
      )
    // Made old while in flight: the server changed after this load asked, so its
    // answer may not have the change. Whoever waits gets a load that starts now;
    // only a key made old again and again settles for the answer it has, and then
    // never as fresh.
    const madeOld = () =>
      Bool.match(retries < MAX_RELOADS, {
        onTrue: () => Effect.succeedNone,
        onFalse: () => Effect.map(write(name, data, 0, 0, loadedEntry, reads, elsewhere.epochs), committed),
      })
    const written = () => {
      // Fresh for as long as the response said, or the read's own time where it said nothing.
      const freshUntil =
        at +
        Option.getOrElse(
          Option.flatMapNullishOr(said, (said) => said.freshFor),
          () => options.staleMillis,
        )
      const usableUntil = Option.match(said, {
        onNone: () => Number.POSITIVE_INFINITY,
        onSome: (said) => freshUntil + said.staleFor,
      })
      return Effect.map(write(name, data, freshUntil, usableUntil, loadedEntry, reads, elsewhere.epochs), committed)
    }

    const outdatedReads = reads.size > 0 && !(yield* readsCurrent(reads))
    return yield* Option.match(latest, {
      onSome: (held) => Effect.succeed(kept(held)),
      onNone: () =>
        Match.value({
          noStore: Option.exists(said, (said) => !said.keep),
          old: outdatedReads || elsewhere.madeOld || touchedSince(current, [name, ...tags], from),
        }).pipe(
          Match.when({ noStore: true }, () =>
            Bool.match(outdatedReads && retries < MAX_RELOADS, {
              onTrue: () => Effect.succeedNone,
              onFalse: forThisReadOnly,
            }),
          ),
          Match.when({ old: true }, madeOld),
          Match.orElse(written),
        ),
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
