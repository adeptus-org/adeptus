import { stamp } from "../../core/loads/Execution"
import { queryNameOfTag } from "../../core/query/Key"
import { carryOperation } from "../../core/journal/OperationEnvelope"
import { Array as Arr, Boolean as Bool, Context, Effect, HashMap, Layer, Option, Ref, Schema } from "effect"
import { SessionEntries } from "./Entries"
import { SessionStorage } from "./Durable"
import { SessionPublication } from "./Publication"
import { heldOf, holding, noReads } from "./State"
import type { Entry } from "./State"

// Prepare the application value before entering conditional publication.

export const make = /*#__PURE__*/ Effect.gen(function* () {
  const entries = yield* SessionEntries
  const durable = yield* SessionStorage
  const { commit } = yield* SessionPublication
  const { state, used, entryNow } = entries
  const { version, unstore } = durable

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
  const revoked = (
    name: string,
    reads = noReads,
    families: ReadonlyArray<string> = [],
    names: ReadonlyArray<string> = [],
    ifCurrent?: Effect.Effect<boolean>,
  ) => {
    const tags = new Set(names)
    return commit(name, {
      reads,
      families,
      tags,
      ifCurrent,
      epochs: {},
      persist: (revision) =>
        Effect.as(unstore(name), [
          revision,
          (entry: Entry) => ({ ...entry, onceVersion: revision.token, tags, held: Option.none() }),
        ] as const),
    })
  }

  /** Recheck a conditional write after encoding. None means the base changed. */
  const write = Effect.fn("Store.write")(function* (
    name: string,
    data: unknown,
    freshUntil: number,
    usableUntil: number,
    update: (entry: Entry) => Entry = (entry) => entry,
    reads: ReadonlyMap<string, string> = noReads,
    options: {
      readonly ifCurrent?: Effect.Effect<boolean>
      readonly epochs?: Readonly<Record<string, string>>
      readonly replace?: boolean
      readonly validatedBy?: symbol | undefined
      readonly execution?: symbol | undefined
    } = {},
  ) {
    used(name)
    const entry = update(yield* entryNow(name))
    // A load's answer comes with the epochs it was checked against as it landed: read
    // again here, an expiry another writer made meanwhile would be taken for one it saw.
    const { epochs, replace = false, validatedBy, execution } = options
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
    return yield* commit(name, {
      reads,
      families,
      tags: entry.tags,
      replace,
      epochs,
      ifCurrent: options.ifCurrent,
      persist: ({ token, previous }, stamps) =>
        Effect.gen(function* () {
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
          } else if (durable.atomic) yield* unstore(name)
          const shown = stamp(
            carryOperation({ ...heldOf(data, freshUntil, usableUntil, token, stamps), validatedBy }),
            execution,
          )
          return [{ ...shown, previous }, (live: Entry) => holding(update(live), shown)] as const
        }),
    })
  })

  return { inputsOf, revoked, write }
})

export type Writes = Effect.Success<typeof make>

export class SessionWrites
  extends /*#__PURE__*/ Context.Service<SessionWrites, Writes>()("adeptus/cache/SessionWrites") {}

export const layer = /*#__PURE__*/ Layer.effect(SessionWrites, make)
