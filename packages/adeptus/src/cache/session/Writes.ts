import { stamp } from "../../core/loads/Execution"
import { queryNameOfTag } from "../../core/query/Key"
import { carryOperation } from "../../core/journal/OperationEnvelope"
import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, Option, Ref, Schema } from "effect"
import { SessionEntries } from "./Entries"
import { expiryNames } from "../../core/cache/Coherence"
import { SessionStorage } from "./Durable"
import type * as Durable from "./Durable"
import { entryOf, heldOf, holding, noReads, touching, withEntry, withReads } from "./State"
import type { Entry } from "./State"

// What writes a key: its version, memory and the storage, as one step; or, for a
// `no-store` answer, its mark that nothing is held or stored of it.

type Storage = Pick<Durable.Storage, "version" | "nextVersion" | "setVersion" | "unstore" | "epochsOf" | "save">

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable: Storage = yield* SessionStorage
  const { state, used, entryNow, tell } = entries
  const { version, nextVersion, setVersion, unstore, epochsOf } = durable

  /** A child's own inputs belong to the version the parent saw. If a later value
   * replaced it, include the child but never follow the replacement. */
  const inputsOf = Effect.fnUntraced(function* (reads: ReadonlyMap<string, string>) {
    const inputs = new Map(reads)
    const graph = (yield* Ref.get(state)).builtFrom
    for (const [key, expected] of inputs) {
      const children = HashMap.get(graph, key)
      if (Option.isNone(children) || (yield* version(key)) !== expected) continue
      for (const [child, revision] of children.value) if (!inputs.has(child)) inputs.set(child, revision)
    }
    return [...inputs.keys()]
  })

  /** A `no-store` answer's mark on its key: neither held nor stored, at a new version,
   * so no snapshot or copy taken before it is current any more. */
  const revoked = Effect.fnUntraced(function* (
    name: string,
    reads = noReads,
    queries: ReadonlyArray<string> = [],
    tags: ReadonlyArray<string> = [],
  ) {
    const revision = yield* nextVersion(name)
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        yield* setVersion(name, revision.token)
        yield* unstore(name)
        yield* Ref.update(state, (s) => {
          // A navigation/visible screen owns these edges until it leaves. Neither
          // the response value nor its dependency graph is written to disk.
          const next = withReads(s, name, reads, queries)
          return touching(
            withEntry(next, name, (entry) => ({
              ...entry,
              onceVersion: revision.token,
              tags: new Set(tags),
              held: Option.none(),
            })),
            [name],
          )
        })
        yield* tell(name)
      }),
    )
    return revision
  })

  /** Writes a key's value: its version, memory and the storage, as one step. Gives
   * what is held of it. */
  const write = Effect.fn("Store.write")(function* (
    name: string,
    data: unknown,
    freshUntil: number,
    usableUntil: number,
    update: (entry: Entry) => Entry = (entry) => entry,
    reads: ReadonlyMap<string, string> = noReads,
    options: {
      readonly epochs?: Readonly<Record<string, string>>
      readonly replace?: Effect.Effect<Readonly<Record<string, string>>>
      readonly validatedBy?: symbol | undefined
      readonly execution?: symbol | undefined
    } = {},
  ) {
    used(name)
    const entry = update(yield* entryNow(name))
    // A load's answer comes with the epochs it was checked against as it landed: read
    // again here, an expiry another writer made meanwhile would be taken for one it saw.
    const { epochs, replace, validatedBy, execution } = options
    const observed = epochs ?? (yield* epochsOf(expiryNames(name, entry.tags)))
    const { token, previous } = yield* nextVersion(name)
    // App codecs can suspend indefinitely. Run them before the first external
    // write, with the same JSON representation Persistence uses for this schema.
    // A query tag has no exact revision to check on a cold read. Keep the
    // projection in this session until a local load observes the actual keys.
    const families = Arr.getSomes(Array.from(reads.keys(), queryNameOfTag))
    const encoded = yield* Option.match(
      Option.filter(entry.schema, () => entry.storesValue && families.length === 0),
      {
        onNone: () => Effect.succeedNone,
        onSome: (schema) => Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(data)),
      },
    )
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        // Only an explicit replacement changes the invalidation name observed
        // by fallbacks. The replacement itself carries the new stamp.
        const stamps = replace ? { ...observed, ...(yield* replace) } : observed
        yield* setVersion(name, token)
        // Built from the entry as it is now, not as it was before the I/O above: what
        // is written outside the key's lock meanwhile (a load's `loadedFrom`, a read's
        // schema) stays. Tags change only under the lock, so they still are the ones
        // the stamps and the encoding were made for.
        const shown = yield* Ref.modify(state, (s) => {
          const live = update(entryOf(s, name))
          const held = stamp(
            carryOperation({ ...heldOf(data, freshUntil, usableUntil, token, stamps), validatedBy }),
            execution,
          )
          return [
            held,
            touching(
              withEntry(withReads(s, name, reads, families), name, () => holding(live, held)),
              [name],
            ),
          ] as const
        })
        if (Option.isSome(encoded)) {
          yield* durable.save(name, {
            value: encoded.value,
            freshUntil,
            usableUntil,
            version: token,
            epochs: stamps,
            tags: [...entry.tags],
            ...Bool.match(reads.size > 0, { onTrue: () => ({ reads: [...reads] }), onFalse: () => ({}) }),
          })
        }
        yield* tell(name)
        return { ...shown, previous }
      }),
    )
  })

  return { inputsOf, revoked, write }
})

export type Writes = Effect.Success<typeof make>

export class SessionWrites
  extends /*#__PURE__*/ Context.Service<SessionWrites, Writes>()("adeptus/cache/SessionWrites") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionWrites, make)
