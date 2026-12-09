import { Effect, Option, Schema } from "effect"
import { SnapshotStamp, VersionToken } from "../Store"
import type { Codec, StoreShape } from "../Store"
import { bindCacheKey, InvalidCacheWrite } from "../CacheKey"

// The router's own part of a history entry's state.

export const STATE_KEY = "effect-router"

/** What the router keeps in a history entry, under its own key. The entry's state
 * outlives the page and any code may write it: it is decoded as it is read. Each
 * value in it is encoded with its own route's schema, and decoded with it in turn. */
export const Snapshot = Schema.Struct({
  version: VersionToken,
  usableUntil: Schema.optional(SnapshotStamp.fields.usableUntil),
  epochs: Schema.optional(SnapshotStamp.fields.epochs),
  value: Schema.Unknown,
})

export type Snapshot = typeof Snapshot.Type

export const OwnState = Schema.Struct({
  /** The session it was written for: another session's is not read as its own. */
  identity: Schema.optional(Schema.String),
  /** The loader's data: a snapshot of its cache key at `version`. */
  data: Schema.optional(Schema.Struct({ href: Schema.String, key: Schema.String, ...Snapshot.fields })),
  resources: Schema.optional(Schema.Record(Schema.String, Schema.Struct({ ...Snapshot.fields, key: Schema.optional(Schema.String) }))),
})

export type OwnState = typeof OwnState.Type

export const EntryState = Schema.Struct({ [STATE_KEY]: OwnState })

export const ownState = (entryState: unknown): OwnState =>
  Option.match(Schema.decodeUnknownOption(EntryState)(entryState), {
    onNone: () => ({}),
    onSome: (state) => state[STATE_KEY],
  })

// The app's schemas (what a route persists) may be asynchronous: they
// are run as Effects. One that fails is a value that is not there.
export const decoded = (schema: Codec, raw: unknown) => Effect.option(Schema.decodeUnknownEffect(schema)(raw))
export const encoded = (schema: Codec, value: unknown) => Effect.option(Schema.encodeUnknownEffect(schema)(value))

/** A snapshot may only supply the reader whose data contract owns its key. A collision
 * leaves the snapshot unused so the normal route read can report its own load defect. */
export const claimSnapshot = (store: StoreShape, key: string, schema: Codec) =>
  store[bindCacheKey](key, schema.ast, schema).pipe(
    Effect.as(true),
    Effect.catchDefect((defect) => defect instanceof InvalidCacheWrite ? Effect.succeed(false) : Effect.die(defect)),
  )
