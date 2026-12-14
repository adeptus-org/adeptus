import { Array as Arr, Clock, Context, Effect, MutableHashSet, Option, Record, Schema } from "effect"
import type { DataKey } from "../../core/Ids"
import { DocumentPayload } from "../../screen/DocumentPayload"
import { RenderId } from "../../renderer/Markers"
import { inScript } from "../../renderer/Html"
import { inputsOfRead } from "../../core/cache/CacheContract"
import { disclosedKeys, observations } from "./PayloadDependencies"
import type { DecodedMatch } from "../../core/route/Route"
import type { DataContract } from "../../core/router/reads/Queries"
import type { LevelRead } from "../../core/router/reads/Shapes"
import { LateEntry, type ServerPayload } from "../../core/ServerPayload"
import { sharedTiming, type PreparedEntry } from "./PayloadTiming"
import type { InitialDatum, ShippedEntry } from "../../core/ServerPayload"
import * as Store from "../../core/store/Store"
import { holdsRedacted } from "../../core/redacted"
import { withPublicJournal } from "./PublicJournal"

/** Where each render's id comes from: a random UUID unless a test says otherwise. */
export const RenderIds = Context.Reference<{ readonly next: Effect.Effect<RenderId> }>("adeptus/server/RenderIds", {
  defaultValue: () => ({ next: Effect.sync(() => RenderId.make(crypto.randomUUID())) }),
})

/** The payload's JSON, safe in a `<script>`. */
export const serializeDocument = (payload: DocumentPayload): string =>
  inScript(JSON.stringify(Schema.encodeSync(DocumentPayload)(withPublicJournal(payload))))

export const serializePayload: (payload: ServerPayload) => string = serializeDocument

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

/** Says why a value broke the contract that ships it: a bug in the app, which the
 * browser would otherwise meet as a screen it cannot draw, with nothing logged. */
const tellUnshippable = (query: DataContract, schema: "success" | "error") => (error: Schema.SchemaError) =>
  Effect.logError(
    `The ${query.source.definition.name} query's value does not match its ${schema} schema, so the server did not ship it:\n${error.message}`,
  )

/** A query's value encoded with its JSON codec (`success`). None if it does not encode. */
export const encodedSuccess = (query: DataContract, data: unknown): Effect.Effect<Option.Option<unknown>> =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(data).pipe(
    Effect.tapError(tellUnshippable(query, "success")),
    Effect.option,
  )

/** A query's value as the entry's result, encoded with its JSON codec. None if it does not encode. */
const successOf = (query: DataContract, data: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.map(encodedSuccess(query, data), Option.map((value): ShippedEntry["result"] => ({ _tag: "Success", value })))

/** An error a query declares, as the entry's result, encoded with its `error`. None if it does not encode. */
export const failureOf = (query: DataContract, error: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.error))(error).pipe(
    Effect.map((encoded): ShippedEntry["result"] => ({ _tag: "Failure", error: encoded })),
    Effect.tapError(tellUnshippable(query, "error")),
    Effect.option,
  )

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
  key: DataKey, query: DataContract, answer: Store.CacheRead,
): Effect.Effect<Option.Option<EncodedRead>> =>
  Effect.map(successOf(query, answer.data), Option.map((result) => ({
    entry: { ...entryOf(key, query, answer.lifetime, result, inputsOfRead(answer)), at: answer.at },
    data: answer.data,
  })))

/** A shared key must identify a single revision and value. All readers
 * contribute their own storage restrictions and remaining lifetime. */
export const sharedReads = (reads: ReadonlyArray<LevelRead>) => {
  const groups = Arr.groupBy(reads, read => read.key)
  return Record.filter(groups, group => {
    const [first] = group
    return group.every(read =>
      read.version === first.version && Object.is(read.data, first.data))
  })
}

type SharedReads = ReturnType<typeof sharedReads>

/** Each response must permit reuse, independently of what SSR retained. */
const storable = (readers: Arr.NonEmptyReadonlyArray<LevelRead>) => readers.every(read => read.storable)

export const branchEntry = (reads: SharedReads) =>
  ({ key, query }: { readonly key: DataKey; readonly query: DataContract }) =>
    Option.match(Option.filter(Record.get(reads, key), storable), {
      onNone: () => Effect.succeedNone,
      onSome: readers => Effect.gen(function*() {
        const [first] = readers
        const encoded = yield* successOf(query, first.data)
        const timing = sharedTiming(readers, yield* Clock.currentTimeMillis)
        const dependencies = Arr.dedupe(readers.flatMap(read => read.inputs))
        return Option.map(encoded, result => ({
          entry: { ...entryOf(key, query, timing.lifetime, result, dependencies), ...timing },
          data: first.data,
        }))
      }),
    })

/** Encode private answers and observations without exposing hidden arguments. */
export const onceAnswers = Effect.fnUntraced(function*(
  reads: SharedReads, branch: ReadonlyArray<Queried>, payload: Pick<ServerPayload, "entries" | "pending">,
): Effect.fn.Return<ReadonlyArray<InitialDatum>> {
  const cached = new Set(payload.entries.map(entry => entry.key))
  const candidates = Object.values(reads).filter(group => !storable(group) && !cached.has(group[0].key))
  const answers = Arr.getSomes(yield* Effect.forEach(candidates, readers => {
    const [first] = readers
    return Option.match(Arr.findFirst(branch, level => level.at.route.id === first.routeId), {
      onNone: () => Effect.succeedNone,
      onSome: ({ query }) => Effect.gen(function*() {
        const encoded = yield* encodedSuccess(query, first.data)
        return Option.map(encoded, value => ({
          datum: { key: first.key, query: query.source.definition.name, value },
          inputs: Arr.dedupe(readers.flatMap(read => read.inputs)),
        }))
      }),
    })
  }))

  const disclosed = disclosedKeys(payload)
  for (const { datum } of answers) disclosed.add(datum.key)
  return answers.map(({ datum, inputs }) => ({ ...datum, ...observations(inputs, disclosed) }))
})
