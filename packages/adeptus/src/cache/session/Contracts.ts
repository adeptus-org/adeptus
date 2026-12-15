import { Boolean as Bool, Context, Effect, Layer, Option, Ref } from "effect"
import { cacheOwner, contractMismatch } from "../../core/cache/CacheKey"
import type { Codec, ReadOptions } from "../../core/cache/CacheContract"
import { SessionEntries } from "./Entries"
import { fitting } from "./Held"
import { withEntry } from "./State"
import type { Entry } from "./State"

// The contract a key is held under: who owns its name, and the schema its value is of.
// A reader claims it before it loads; a writer checks it under the key's lock.

/** An entry claimed by `owner`, kept with `schema` where it had none. */
export const claiming =
  (owner: object, schema?: Codec) =>
  (entry: Entry): Entry =>
    Bool.match(entry.owner === owner, {
      onTrue: () => entry,
      onFalse: () => ({ ...entry, owner, schema: Option.orElse(Option.fromUndefinedOr(schema), () => entry.schema) }),
    })

/** Whether `owner` may claim an entry with `schema`: the same owner, or none yet whose
 * schema and value agree. A defect otherwise. */
export const checkContract = /*#__PURE__*/ Effect.fnUntraced(function* (
  name: string,
  entry: Entry,
  owner: object,
  schema?: Codec,
) {
  if (entry.owner === owner) return
  if (entry.owner !== undefined || Option.exists(entry.schema, (registered) => registered.ast !== schema?.ast)) {
    return yield* Effect.die(contractMismatch(name))
  }
  if (Option.isSome(entry.held)) {
    if (!schema) return yield* Effect.die(contractMismatch(name))
    yield* fitting(name, Option.some(schema), entry.held.value.data)
  }
})

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const { state, used, peekEntry, entryNow, serially } = entries

  // A reader claims its contract before starting its load. A typed mutation checks
  // the same contract under the lock and publishes the claim together with its value.
  const bind = (name: string, owner: object, schema?: Codec): Effect.Effect<void> =>
    Effect.suspend(() => {
      used(name)
      return Bool.match(peekEntry(name).owner === owner, {
        onTrue: () => Effect.void,
        onFalse: () =>
          serially(name)(
            Effect.gen(function* () {
              yield* checkContract(name, yield* entryNow(name), owner, schema)
              yield* Ref.update(state, (s) => withEntry(s, name, claiming(owner, schema)))
            }),
          ),
      })
    })

  // Public low-level reads may use the same name. They cannot replace a private
  // loader's value or introduce a different value type under a shared contract.
  const checkReader = (name: string, options: ReadOptions): Effect.Effect<void> =>
    Effect.suspend(() =>
      Option.match(Option.fromUndefinedOr(options[cacheOwner]), {
        onSome: (owner) => bind(name, owner, options.schema),
        onNone: () => {
          const current = peekEntry(name)
          return Bool.match(current.owner === undefined || current.owner === options.schema?.ast, {
            onTrue: () => Effect.void,
            onFalse: () => Effect.die(contractMismatch(name)),
          })
        },
      }),
    )

  return { bind, checkReader }
})

export type Contracts = Effect.Success<typeof make>

export class SessionContracts
  extends /*#__PURE__*/ Context.Service<SessionContracts, Contracts>()("adeptus/cache/SessionContracts") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionContracts, make)
