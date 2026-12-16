import { Array as Arr, HashMap, Option, Schema } from "effect"
import { VersionToken } from "../../core/cache/CacheContract"
import type { Codec } from "../../core/cache/CacheContract"

const Held = /*#__PURE__*/ Schema.Struct({
  /** The value as written. */
  data: Schema.Unknown,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
  version: VersionToken,
  epochs: /*#__PURE__*/ Schema.Record(Schema.String, VersionToken),
})
/** Only a still-fresh in-memory value can satisfy the same write twice.
 * The marker never goes to storage or survives replacement of the value. */
export type Held = typeof Held.Type & { readonly validatedBy?: symbol | undefined }

export interface Entry {
  /** Enabled by a read or adoption that requested persistent storage. Binding a type alone only validates memory. */
  readonly onceVersion?: string | undefined
  readonly storesValue: boolean
  readonly owner?: object | undefined
  readonly known: boolean
  readonly held: Option.Option<Held>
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
export const withReads = (
  s: State,
  name: string,
  reads: ReadonlyMap<string, string>,
  queries: ReadonlyArray<string> = [],
): State => ({
  ...s,
  queryFamilies: queries.length ? HashMap.set(s.queryFamilies, name, queries) : HashMap.remove(s.queryFamilies, name),
  builtFrom: reads.size ? HashMap.set(s.builtFrom, name, reads) : HashMap.remove(s.builtFrom, name),
})

const emptyEntry: Entry = {
  storesValue: false,
  known: false,
  held: /*#__PURE__*/ Option.none(),
  tags: new Set(),
  schema: /*#__PURE__*/ Option.none(),
  loadedFrom: 0,
}

export const entryOf = (state: State, name: string): Entry =>
  Option.getOrElse(HashMap.get(state.entries, name), () => emptyEntry)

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

/** A value as it is held: what was written, with its times and its version. */
export const heldOf = (
  data: unknown,
  freshUntil: number,
  usableUntil: number,
  version: string,
  epochs: Held["epochs"],
): Held => ({ data, freshUntil, usableUntil, version, epochs })

export const holding = (entry: Entry, held: Held): Entry => ({
  ...entry,
  onceVersion: undefined,
  known: true,
  held: Option.some(held),
})

/** No longer fresh: drawn, and loaded again behind what it shows. */
export const staled = (entry: Entry): Entry => ({
  ...entry,
  held: Option.map(entry.held, (held) => ({ ...held, freshUntil: 0 })),
})

/** Made old: nothing is held, and the next read loads it again. */
export const expiredEntry = (entry: Entry): Entry => ({ ...entry, onceVersion: undefined, held: Option.none() })
