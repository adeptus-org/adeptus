import { Array as Arr, Clock, Context, Effect, MutableHashSet, Option, Schema } from "effect"
import { RenderId } from "../../renderer/Markers"
import { inScript } from "../../renderer/Html"
import { queryNameOfKey } from "../../core/query/Key"
import type { DecodedMatch } from "../../core/route/Route"
import type { DataContract } from "../../core/router/reads/Queries"
import type { LevelRead } from "../../core/router/reads/Shapes"
import { LateEntry, ServerPayload } from "../../core/ServerPayload"
import { shorterLifetime } from "../../core/query/Timing"
import { timingAt, type PreparedDatum, type PreparedEntry } from "./PayloadTiming"
import type { ShippedEntry } from "../../core/ServerPayload"
import * as Store from "../../core/store/Store"
import { holdsRedacted } from "../../core/redacted"
import { withPublicJournal } from "./PublicJournal"

/** Where each render's id comes from: a random UUID unless a test says otherwise. */
export const RenderIds = Context.Reference<{ readonly next: Effect.Effect<RenderId> }>("effect-router/server/RenderIds", {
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
const encodedSuccess = (query: DataContract, data: unknown): Effect.Effect<Option.Option<unknown>> =>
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
  key: string, query: DataContract, lifetime: Store.Lifetime, result: ShippedEntry["result"], builtFrom: ReadonlyArray<string>,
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
  key: string, query: DataContract, answer: Pick<Store.CacheRead, "data" | "lifetime" | "at" | "builtFrom">,
): Effect.Effect<Option.Option<EncodedRead>> =>
  Effect.map(successOf(query, answer.data), Option.map((result) => ({
    entry: { ...entryOf(key, query, answer.lifetime, result, answer.builtFrom), at: answer.at },
    data: answer.data,
  })))

/** A shared key can represent several levels only when they all drew the same revision. */
export const branchEntry = (reads: ReadonlyArray<LevelRead>) => {
  const byKey = Map.groupBy(reads, (read) => read.key)
  return ({ key, query }: { readonly key: string; readonly query: DataContract }) => {
    const levels = byKey.get(key) ?? []
    const [first] = levels
    if (!first || !levels.every((level) => level.keep && level.version === first.version && Object.is(level.data, first.data))) {
      return Effect.succeedNone
    }
    return shipped(key, query, first)
  }
}

/** Encode unretained answers for the initial draw. Shared scalars can come from
 * different reads in a non-retaining cache, so all their reuse limits and inputs apply. */
export const onceAnswers = Effect.fnUntraced(function*(
  reads: ReadonlyArray<LevelRead>, branch: ReadonlyArray<Queried>, payload: Pick<ServerPayload, "entries" | "pending">,
): Effect.fn.Return<ReadonlyArray<PreparedDatum>> {
  const cached = new Set(payload.entries.map(entry => entry.key))
  const answers = Arr.getSomes(yield* Effect.forEach(Object.values(Arr.groupBy(reads, read => read.key)), readers => {
    const [first] = readers
    const eligible = !cached.has(first.key) && readers.every(read =>
      !read.keep && read.version === first.version && Object.is(read.data, first.data))
    if (!eligible) return Effect.succeedNone
    const level = branch.find(level => level.at.route.id === first.routeId)
    if (!level) return Effect.succeedNone
    return Effect.map(Effect.all([encodedSuccess(level.query, first.data), Clock.currentTimeMillis]), ([encoded, now]) =>
      Option.map(encoded, (value) => {
        const datum = { key: first.key, query: level.query.source.definition.name, value }
        const inputs = Arr.dedupe(readers.flatMap((read) => read.inputs ?? []))
        if (!readers.every((read) => read.storable)) return { datum, inputs }
        const timings = readers.map((read) => timingAt(read.lifetime, read.at, now))
        const lifetime = timings.map((one) => one.lifetime).reduce(shorterLifetime)
        const aged = timings.some((one) => one.becameStale)
        return { datum: { ...datum, storable: true, lifetime, at: now, ...(aged && { becameStale: true as const }) }, inputs }
      }))
  }))

  const disclosed = new Set([
    ...payload.entries.flatMap(entry => [entry.key, ...(entry.builtFrom ?? [])]),
    ...payload.pending.map(entry => entry.key),
    ...answers.map(({ datum }) => datum.key),
  ])
  return answers.map(({ datum, inputs }) => {
    const keys = inputs.filter(key => disclosed.has(key))
    const queries = Arr.dedupe(inputs.filter(key => !disclosed.has(key)).flatMap(key => Option.toArray(queryNameOfKey(key))))
    return keys.length || queries.length ? {
      ...datum, observes: { ...(keys.length ? { keys } : {}), ...(queries.length ? { queries } : {}) },
    } : datum
  })
})
