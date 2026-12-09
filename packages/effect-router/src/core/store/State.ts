import { Array as Arr, Effect, HashMap, Option, Schema } from "effect"
import { VersionToken } from "./Persistence"
import type { Codec } from "./Service"

const Held = Schema.Struct({
  /** The value as written. */
  base: Schema.Unknown,
  /** The value with the pending changes over it: what is shown. */
  data: Schema.Unknown,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
  version: VersionToken,
  /** Local revision of an optimistic projection. Only the committed version goes to disk. */
  projection: Schema.optional(VersionToken),
  epochs: Schema.Record(Schema.String, VersionToken),
})
export type Held = typeof Held.Type

/** An optimistic change over a store's key: each its own, among every change made
 * over that store, whichever router or action made it. */
export const PatchId = Schema.Number.pipe(Schema.brand("PatchId"))
export type PatchId = typeof PatchId.Type

export interface Patch {
  readonly id: PatchId
  readonly change: (data: unknown) => Effect.Effect<unknown>
  /** Kept by its action: part of what was written once every patch before it is kept too. */
  readonly confirmed: boolean
}

export interface Entry {
  /** Enabled by a read or adoption that requested persistent storage. Binding a type alone only validates memory. */
  readonly once?: boolean
  readonly storesValue: boolean
  readonly owner?: object | undefined
  readonly known: boolean
  readonly held: Option.Option<Held>
  readonly patches: ReadonlyArray<Patch>
  readonly tags: ReadonlySet<string>
  readonly schema: Option.Option<Codec>
  /** The clock when the load in flight started. */
  readonly loadedFrom: number
}

export interface State {
  readonly clock: number
  readonly queryFamilies: HashMap.HashMap<string, ReadonlyArray<string>>
  readonly builtFrom: HashMap.HashMap<string, ReadonlyMap<string, string>>
  readonly entries: HashMap.HashMap<string, Entry>
  /** When each key or tag was last written, expired or invalidated. */
  readonly touched: HashMap.HashMap<string, number>
}

export const noReads: ReadonlyMap<string, string> = new Map()
export const withReads = (s: State, name: string, reads: ReadonlyMap<string, string>, queries: ReadonlyArray<string> = []): State => ({
  ...s,
  queryFamilies: queries.length ? HashMap.set(s.queryFamilies, name, queries) : HashMap.remove(s.queryFamilies, name),
  builtFrom: reads.size ? HashMap.set(s.builtFrom, name, reads) : HashMap.remove(s.builtFrom, name),
})

const emptyEntry: Entry = { storesValue: false, known: false, held: Option.none(), patches: [], tags: new Set(), schema: Option.none(), loadedFrom: 0 }

export const entryOf = (state: State, name: string): Entry => Option.getOrElse(HashMap.get(state.entries, name), () => emptyEntry)

export const withEntry = (state: State, name: string, change: (entry: Entry) => Entry): State => ({
  ...state,
  entries: HashMap.set(state.entries, name, change(entryOf(state, name))),
})

/** Each name touched now, one tick of the clock after the one before it. */
export const touching = (state: State, names: Iterable<string>): State =>
  Arr.reduce(Arr.fromIterable(names), state, (s, name) => ({
    ...s,
    clock: s.clock + 1,
    touched: HashMap.set(s.touched, name, s.clock + 1),
  }))

export const touchedAt = (state: State, name: string) => Option.getOrElse(HashMap.get(state.touched, name), () => 0)

export const touchedSince = (state: State, names: Iterable<string>, since: number) =>
  Arr.fromIterable(names).some((name) => touchedAt(state, name) > since)

export const compose = (patches: ReadonlyArray<Patch>, base: unknown) =>
  Effect.reduce(patches, () => base, (data, patch) => patch.change(data))

/** A value as it is held: what was written, and what is shown, with the pending
 * changes over it. */
export const heldOf = (
  base: unknown, data: unknown, freshUntil: number, usableUntil: number, version: string, epochs: Held["epochs"],
): Held => ({ base, data, freshUntil, usableUntil, version, epochs })

export const holding = (entry: Entry, held: Held): Entry => ({ ...entry, once: false, known: true, held: Option.some(held) })

/** The patches changed: what is shown is worked out again from what was written. */
export const repatched = (entry: Entry, patches: ReadonlyArray<Patch>, data: unknown, projection: string | undefined): Entry => ({
  ...entry,
  patches,
  held: Option.map(entry.held, (held) => ({ ...held, data, projection })),
})

/** No longer fresh: drawn, and loaded again behind what it shows. */
export const staled = (entry: Entry): Entry => ({ ...entry, held: Option.map(entry.held, (held) => ({ ...held, freshUntil: 0 })) })

/** Made old: nothing is held, but under a pending change, whose value stays to be
 * shown and is never used as it is. */
export const expiredEntry = (entry: Entry): Entry => ({
  ...entry,
  held: Option.map(
    Option.filter(entry.held, () => entry.patches.length > 0),
    (held) => ({ ...held, freshUntil: 0, usableUntil: 0 }),
  ),
})

/** How a pending change is settled: kept (confirmed, until every one before it is
 * too), or taken back. */
export const settling: { readonly [How in "keep" | "unpatch"]: (patches: ReadonlyArray<Patch>, id: number) => ReadonlyArray<Patch> } = {
  keep: (patches, id) => patches.map((patch) => ({ ...patch, confirmed: patch.confirmed || patch.id === id })),
  unpatch: (patches, id) => patches.filter((patch) => patch.id !== id),
}

export const settleSpan = { keep: "Store.keep", unpatch: "Store.unpatch" } as const
