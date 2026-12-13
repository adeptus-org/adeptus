import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Filter, MutableHashSet, Option, Record, Schema } from "effect"
import type { DataKey } from "../../core/Ids"
import { RenderId } from "../../renderer/Markers"
import { inScript } from "../../renderer/Html"
import { queryNameOfKey } from "../../core/query/Key"
import type { DecodedMatch } from "../../core/route/Route"
import type { DataContract } from "../../core/router/reads/Queries"
import type { LevelRead } from "../../core/router/reads/Shapes"
import { LateEntry, ServerPayload } from "../../core/ServerPayload"
import { sharedTiming, type PreparedDatum, type PreparedEntry } from "./PayloadTiming"
import type { InitialDatum, ShippedEntry } from "../../core/ServerPayload"
import * as Store from "../../core/store/Store"
import { holdsRedacted } from "../../core/redacted"
import { withPublicJournal } from "./PublicJournal"

/** Where each render's id comes from: a random UUID unless a test says otherwise. */
export const RenderIds = Context.Reference<{ readonly next: Effect.Effect<RenderId> }>("adeptus/server/RenderIds", {
  defaultValue: () => ({ next: Effect.sync(() => RenderId.make(crypto.randomUUID())) }),
})

/** The payload's JSON, safe in a `<script>`. */
export const serializePayload = (payload: ServerPayload): string =>
  inScript(JSON.stringify(Schema.encodeSync(ServerPayload)(withPublicJournal(payload))))

/** A late entry's JSON, as safe in a `<script>` as the payload's. */
export const serializeLate = (entry: LateEntry): string =>
  inScript(JSON.stringify(Schema.encodeSync(LateEntry)(entry)))

/** A matched level with a public payload contract. */
export interface Queried {
  readonly at: DecodedMatch
  readonly query: DataContract
}

/** No time left: an entry that says what happened, and is never drawn as fresh. */
export const SPENT: Store.Lifetime = Store.spent

/** Whether a query's schemas hold a `Schema.Redacted`: one that does never leaves the
 * server, and the client loads it. */
export const secret = (query: DataContract) => {
  const { args, error, success } = query.source.definition
  return [args, success, error].some(holdsRedacted)
}

/** Says once, for each handler, which queries hold a `Schema.Redacted`. */
export const tellRedacted = (said: MutableHashSet.MutableHashSet<string>, queries: ReadonlyArray<DataContract>) => Effect.suspend(() => {
  const news = Arr.dedupe(queries.map((query) => query.source.definition.name)).filter((name) => !MutableHashSet.has(said, name))
  news.forEach((name) => MutableHashSet.add(said, name))
  return Effect.forEach(news, (name) =>
    Effect.logWarning(`The query ${name} holds a Schema.Redacted: it is never shipped from the server, and the client loads it.`), { discard: true })
})

/** A query's value encoded with its JSON codec (`success`). None if it does not encode. */
export const encodedSuccess = (query: DataContract, data: unknown): Effect.Effect<Option.Option<unknown>> =>
  Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(data))

/** A query's value as the entry's result, encoded with its JSON codec. None if it does not encode. */
const successOf = (query: DataContract, data: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.map(encodedSuccess(query, data), Option.map((value): ShippedEntry["result"] => ({ _tag: "Success", value })))

/** An error a query declares, as the entry's result, encoded with its `error`. None if it does not encode. */
export const failureOf = (query: DataContract, error: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.option(Effect.map(
    Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.error))(error),
    (encoded): ShippedEntry["result"] => ({ _tag: "Failure", error: encoded }),
  ))

export const entryOf = (
  key: DataKey, query: DataContract, lifetime: Store.Lifetime, result: ShippedEntry["result"], builtFrom: ReadonlyArray<string>,
): ShippedEntry => ({
  key,
  query: query.source.definition.name,
  lifetime,
  result,
  ...Arr.match(builtFrom, { onEmpty: () => ({}), onNonEmpty: (builtFrom) => ({ builtFrom }) }),
})

type EncodedRead = { readonly entry: PreparedEntry; readonly data: unknown }

/** Prepare the encoded value now and keep the read's timing until the document is emitted. */
export const shipped = (
  key: DataKey, query: DataContract, answer: Pick<Store.CacheRead, "data" | "lifetime" | "at" | "builtFrom">,
): Effect.Effect<Option.Option<EncodedRead>> =>
  Effect.map(successOf(query, answer.data), Option.map((result) => ({
    entry: { ...entryOf(key, query, answer.lifetime, result, answer.builtFrom), at: answer.at },
    data: answer.data,
  })))

/** A key can represent several levels only if all drew the same revision
 * and agree on retention. Both delivery paths use this same snapshot. */
export const sharedReads = (reads: ReadonlyArray<LevelRead>) => {
  const groups = Arr.groupBy(reads, read => read.key)
  return Record.filter(groups, group => {
    const [first] = group
    return group.every(read =>
      read.keep === first.keep && read.version === first.version && Object.is(read.data, first.data))
  })
}

type SharedReads = ReturnType<typeof sharedReads>

export const branchEntry = (reads: SharedReads) =>
  ({ key, query }: { readonly key: DataKey; readonly query: DataContract }) =>
    Option.match(Option.filter(Record.get(reads, key), ([first]) => first.keep), {
      onNone: () => Effect.succeedNone,
      onSome: ([first]) => shipped(key, query, first),
    })

/** Exact keys known to be in the first payload even if a view cannot be drawn. */
export const disclosedKeys = (payload: Pick<ServerPayload, "entries" | "pending">) =>
  new Set<string>([...payload.entries, ...payload.pending].map(({ key }) => key))

/** Only arguments already visible in this document can cross the wire. */
export const observations = (inputs: ReadonlyArray<string>, disclosed: ReadonlySet<string>): Pick<InitialDatum, "observes"> => {
  const [keys, hidden] = Arr.partition(inputs, Filter.fromPredicate((key: string) => disclosed.has(key)))
  const queries = Arr.dedupe(Arr.getSomes(hidden.map(queryNameOfKey)))
  const observes = Record.filter({ keys, queries }, Arr.isArrayNonEmpty)
  return Bool.match(Record.isEmptyRecord(observes), {
    onTrue: () => ({}),
    onFalse: () => ({ observes }),
  })
}

/** Encode unretained answers for the initial draw. Each reader contributes
 * its own invalidation inputs and can shorten the shared reuse window. */
export const onceAnswers = Effect.fnUntraced(function*(
  reads: SharedReads, branch: ReadonlyArray<Queried>, payload: Pick<ServerPayload, "entries" | "pending">,
): Effect.fn.Return<ReadonlyArray<PreparedDatum>> {
  const cached = new Set(payload.entries.map(entry => entry.key))
  const candidates = Object.values(reads).filter(([first]) => !first.keep && !cached.has(first.key))
  const answers = Arr.getSomes(yield* Effect.forEach(candidates, readers => {
    const [first] = readers
    return Option.match(Arr.findFirst(branch, level => level.at.route.id === first.routeId), {
      onNone: () => Effect.succeedNone,
      onSome: ({ query }) => Effect.gen(function*() {
        const encoded = yield* encodedSuccess(query, first.data)
        const now = yield* Clock.currentTimeMillis
        return Option.map(encoded, value => ({
          datum: { key: first.key, query: query.source.definition.name, value, ...sharedTiming(readers, now) },
          inputs: Arr.dedupe(readers.flatMap(read => read.inputs ?? [])),
        }))
      }),
    })
  }))

  const disclosed = disclosedKeys(payload)
  for (const entry of payload.entries) for (const key of entry.builtFrom ?? []) disclosed.add(key)
  for (const { datum } of answers) disclosed.add(datum.key)
  return answers.map(({ datum, inputs }) => ({ ...datum, ...observations(inputs, disclosed) }))
})
