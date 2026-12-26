import { Array as Arr, HashMap, Option, Ref, Schema } from "effect"
import { directTick, familyTick } from "../../core/cache/Coherence"
import { queryNameOfKey } from "../../core/query/Key"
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
  /** Revision retained independently of the payload in a memory generation. */
  readonly revision?: string | undefined
  readonly reservations?: number | undefined
  readonly onceVersion?: string | undefined
  /** Only a read or adoption requesting persistence enables payload storage. */
  readonly storesValue: boolean
  readonly owner?: object | undefined
  readonly known: boolean
  readonly held: Option.Option<Held>
  readonly tags: ReadonlySet<string>
  readonly schema: Option.Option<Codec>
  readonly start?: import("./Starts").Start | undefined
  /** The clock when the load in flight started. */
  readonly loadedFrom: number
  /** Nothing is held, and the key kept what it was built from for a load that received
   * the answer that made it old: a change to one of those still makes it old. */
  readonly follows?: true | undefined
}

export interface State {
  readonly clock: number
  readonly builtFrom: HashMap.HashMap<string, ReadonlyMap<string, string>>
  readonly entries: HashMap.HashMap<string, Entry>
  /** When each key or tag was last written, expired or invalidated. */
  readonly touched: HashMap.HashMap<string, number>
}

export const makeState = () =>
  Ref.make<State>({
    clock: 0,
    entries: HashMap.empty(),
    touched: HashMap.empty(),
    builtFrom: HashMap.empty(),
  })

export const noReads: ReadonlyMap<string, string> = new Map()
export const withReads = (s: State, name: string, reads: ReadonlyMap<string, string>): State => ({
  ...s,
  builtFrom: reads.size ? HashMap.set(s.builtFrom, name, reads) : HashMap.remove(s.builtFrom, name),
})

export const emptyEntry: Entry = {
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

/** Retiring a dependent fences its family observers while a replacement
 * loader keeps the right to validate its own exact reads. */
export const touching = (state: State, names: Iterable<string>, membersOnly = false) =>
  Arr.reduce(Arr.fromIterable(names), state, (s, name) => {
    const family = queryNameOfKey(name)
    if (membersOnly && Option.isNone(family)) return s
    const clock = s.clock + 1
    const touched = membersOnly ? s.touched : HashMap.set(s.touched, directTick(name), clock)
    return {
      ...s,
      clock,
      touched: Option.isSome(family) ? HashMap.set(touched, familyTick(family.value), clock) : touched,
    }
  })

const tickAt = (state: State, id: string) => Option.getOrElse(HashMap.get(state.touched, id), () => 0)
export const touchedAt = (state: State, name: string) => tickAt(state, directTick(name))

export const touchedSince = (
  state: State,
  names: Iterable<string>,
  since: number,
  queries: ReadonlyArray<string> = [],
) =>
  Arr.fromIterable(names).some((name) => touchedAt(state, name) > since) ||
  queries.some((query) => tickAt(state, familyTick(query)) > since)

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
  follows: undefined,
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
export const expiredEntry = (entry: Entry): Entry => ({
  ...entry,
  follows: undefined,
  onceVersion: undefined,
  held: Option.none(),
})
