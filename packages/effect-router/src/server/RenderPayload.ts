import { Array as Arr, Context, Effect, MutableHashSet, Option, Schema } from "effect"
import { RenderId } from "../renderer/Markers"
import { inScript } from "../renderer/Html"
import { queryNameOfKey } from "../core/query/Key"
import type { DecodedMatch } from "../core/Route"
import type { AnyRouteQuery } from "../core/RouteQuery"
import type { LevelRead } from "../core/router/Loads"
import { LateEntry, ServerPayload } from "../core/ServerPayload"
import type { InitialDatum, ShippedEntry } from "../core/ServerPayload"
import * as Store from "../core/Store"
import { holdsRedacted } from "../core/redacted"

/** Where each render's id comes from: a random UUID unless a test says otherwise. */
export const RenderIds = Context.Reference<{ readonly next: Effect.Effect<RenderId> }>("effect-router/server/RenderIds", {
  defaultValue: () => ({ next: Effect.sync(() => RenderId.make(crypto.randomUUID())) }),
})

/** The payload's JSON, safe in a `<script>`. */
export const serializePayload = (payload: ServerPayload): string =>
  inScript(JSON.stringify(Schema.encodeSync(ServerPayload)(payload)))

/** A late entry's JSON, as safe in a `<script>` as the payload's. */
export const serializeLate = (entry: LateEntry): string =>
  inScript(JSON.stringify(Schema.encodeSync(LateEntry)(entry)))

/** A level whose data is a query's entry: the only kind the server loads and ships. */
export interface Queried {
  readonly at: DecodedMatch
  readonly query: AnyRouteQuery
}

/** No time left: an entry that says what happened, and is never drawn as fresh. */
export const SPENT: Store.Lifetime = { freshFor: 0, usableFor: 0 }

/** Whether a query's schemas hold a `Schema.Redacted`: one that does never leaves the
 * server, and the client loads it. */
export const secret = (query: AnyRouteQuery) => {
  const { args, error, success } = query.source.definition
  return [args, success, error].some(holdsRedacted)
}

/** Says once, for each handler, which queries hold a `Schema.Redacted`. */
export const tellRedacted = (said: MutableHashSet.MutableHashSet<string>, queries: ReadonlyArray<AnyRouteQuery>) => Effect.suspend(() => {
  const news = Arr.dedupe(queries.map((query) => query.source.definition.name)).filter((name) => !MutableHashSet.has(said, name))
  news.forEach((name) => MutableHashSet.add(said, name))
  return Effect.forEach(news, (name) =>
    Effect.logWarning(`The query ${name} holds a Schema.Redacted: it is never shipped from the server, and the client loads it.`), { discard: true })
})

/** A query's value encoded with its JSON codec (`success`). None if it does not encode. */
const encodedSuccess = (query: AnyRouteQuery, data: unknown): Effect.Effect<Option.Option<unknown>> =>
  Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.success))(data))

/** A query's value as the entry's result, encoded with its JSON codec. None if it does not encode. */
const successOf = (query: AnyRouteQuery, data: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.map(encodedSuccess(query, data), Option.map((value): ShippedEntry["result"] => ({ _tag: "Success", value })))

/** An error a query declares, as the entry's result, encoded with its `error`. None if it does not encode. */
export const failureOf = (query: AnyRouteQuery, error: unknown): Effect.Effect<Option.Option<ShippedEntry["result"]>> =>
  Effect.option(Effect.map(
    Schema.encodeUnknownEffect(Schema.toCodecJson(query.source.definition.error))(error),
    (encoded): ShippedEntry["result"] => ({ _tag: "Failure", error: encoded }),
  ))

export const entryOf = (
  key: string, query: AnyRouteQuery, lifetime: Store.Lifetime, result: ShippedEntry["result"], builtFrom: ReadonlyArray<string>,
): ShippedEntry => ({
  key,
  query: query.source.definition.name,
  lifetime,
  result,
  ...Arr.match(builtFrom, { onEmpty: () => ({}), onNonEmpty: (builtFrom) => ({ builtFrom }) }),
})

type EncodedRead = { readonly entry: ShippedEntry; readonly data: unknown }

/** Capture the value and its provenance before its codec can suspend. A completed
 * late read whose entry is already gone may be shown once with no reusable lifetime. */
export function shipped(
  store: Store.StoreShape, key: string, query: AnyRouteQuery, expected?: Pick<Store.CacheRead, "data" | "version">
): Effect.Effect<Option.Option<EncodedRead>> {
  return Effect.flatMap(Store.inspect(store, key, expected), (snapshot) => {
    if (Option.isNone(snapshot) && !expected) return Effect.succeedNone
    const { data, lifetime, builtFrom } = Option.getOrElse(snapshot, () => ({ data: expected?.data, lifetime: SPENT, builtFrom: [] }))
    return Effect.map(successOf(query, data), Option.map((result) => ({ entry: entryOf(key, query, lifetime, result, builtFrom), data })))
  })
}

/** A shared key can represent several levels only when they all drew the same revision. */
export const branchEntry = (store: Store.StoreShape, reads: ReadonlyArray<LevelRead> | undefined) => {
  const byKey = reads && Map.groupBy(reads, (read) => read.key)
  return ({ key, query }: { readonly key: string; readonly query: AnyRouteQuery }) => {
    if (!byKey) return shipped(store, key, query)
    const levels = byKey.get(key) ?? []
    const [first] = levels
    if (!first || !levels.every((level) => level.keep && level.version === first.version && Object.is(level.data, first.data))) {
      return Effect.succeedNone
    }
    return shipped(store, key, query, first)
  }
}

/**
 * The no-store answers a Ready screen was decided with: each key whose every reader got
 * the same answer, and none of them may keep it, encoded with its query's `success`.
 * Not one the store holds (it ships as an entry), nor one that does not encode.
 */
export const onceAnswers = Effect.fnUntraced(function*(
  reads: ReadonlyArray<LevelRead>, branch: ReadonlyArray<Queried>, payload: Pick<ServerPayload, "entries" | "pending">,
): Effect.fn.Return<ReadonlyArray<InitialDatum>> {
  const cached = new Set(payload.entries.map(entry => entry.key))
  const answers = Arr.getSomes(yield* Effect.forEach(Object.values(Arr.groupBy(reads, read => read.key)), readers => {
    const [first] = readers
    const eligible = !cached.has(first.key) && readers.every(read =>
      !read.keep && read.version === first.version && Object.is(read.data, first.data))
    const level = eligible ? branch.find(level => level.at.route.id === first.routeId) : undefined
    if (!level) return Effect.succeedNone
    return Effect.map(encodedSuccess(level.query, first.data), Option.map(value => ({
      datum: { key: first.key, query: level.query.source.definition.name, value }, inputs: first.inputs ?? [],
    })))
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
