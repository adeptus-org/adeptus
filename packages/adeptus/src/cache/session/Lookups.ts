import { Boolean as Bool, Context, Effect, Layer, Match, Option, Ref } from "effect"
import { fits } from "../../core/cache/CacheKey"
import { Lookup } from "../../core/cache/Cache"
import { queryTags, type ReadOptions } from "../../core/cache/CacheContract"
import { policyFor } from "../../core/loads/Revalidation"
import { SessionEntries } from "./Entries"
import { SessionPublication } from "./Publication"
import { SessionContracts } from "./Contracts"
import { readHeld } from "./Held"
import { SessionRestoration } from "./Restoration"
import { withEntry } from "./State"

// What a read finds before it loads: memory, or what the storage kept, put in memory.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const { beyondMemory, winner } = yield* SessionRestoration
  const { currentHeld } = yield* SessionPublication
  const { checkReader } = yield* SessionContracts
  const { state, now, used, peekEntry, entryNow, builtFromOf } = entries

  /** What memory, or the storage, answers a read with, after its contract is claimed. */
  const lookup = Effect.fnUntraced(function* (
    name: string,
    options: ReadOptions,
    loading: boolean,
  ): Effect.fn.Return<Lookup, unknown> {
    used(name)
    yield* checkReader(name, options)
    yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
    const schema = Option.fromNullishOr(options.schema)
    const declared = options[queryTags]
    if (options.schema && (!peekEntry(name).storesValue || (declared && peekEntry(name).tags.size === 0))) {
      yield* Ref.update(state, (s) =>
        withEntry(s, name, (entry) => ({
          ...entry,
          storesValue: true,
          tags: declared && !entry.tags.size ? new Set(declared) : entry.tags,
          schema: Option.orElse(entry.schema, () => schema),
        })),
      )
    }
    const { held } = yield* entryNow(name)
    // A key is shared by routes, and held as one of them read it: what memory holds is
    // this read's only if it is of this read's type. Another type is loaded again.
    const mine = yield* Option.match(held, {
      onNone: () => Effect.succeed(true),
      onSome: (held) => fits(schema, held.data),
    })
    const changed = Option.getOrUndefined(held) !== Option.getOrUndefined(peekEntry(name).held)
    const at = now()
    // Fresh, and usable, until those times, not at them: an answer that is stale at once
    // (no-cache) is asked for again on every read, the same millisecond included.
    const validation = options.force ? (yield* policyFor(name))?.validation : undefined
    const usable = Option.filter(
      held,
      (held) =>
        at < held.usableUntil &&
        (!options.force ||
          (mine && validation !== undefined && held.validatedBy === validation && at < held.freshUntil)),
    )

    return yield* Match.value({ changed, another: !mine && !options.force }).pipe(
      // Changed while it was checked: read again.
      Match.when({ changed: true }, () => Effect.succeed(Lookup.Again({ options }))),
      Match.when({ another: true }, () => Effect.succeed(Lookup.Again({ options: { ...options, force: true } }))),
      Match.orElse(() =>
        Option.match(usable, {
          onSome: (held) =>
            Effect.gen(function* () {
              const current = yield* Effect.option(currentHeld(name, held))
              if (Option.isNone(current)) return Lookup.Network()
              if (!current.value) return Lookup.Again({ options })
              const checkedAt = now()
              if (checkedAt >= held.usableUntil || (options.force && checkedAt >= held.freshUntil))
                return Lookup.Network()
              return Lookup.Answered({
                read: {
                  ...readHeld(held, checkedAt, builtFromOf(name)),
                  source: Bool.match(checkedAt >= held.freshUntil, {
                    onTrue: () => "stale-cache" as const,
                    onFalse: () => "cache" as const,
                  }),
                },
              })
            }),
          onNone: () => beyondMemory(name, options, schema, held, loading),
        }),
      ),
    )
  })

  return { lookup, winner }
})

export type Lookups = Effect.Success<typeof make>

export class SessionLookups
  extends /*#__PURE__*/ Context.Service<SessionLookups, Lookups>()("adeptus/cache/SessionLookups") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionLookups, make)
