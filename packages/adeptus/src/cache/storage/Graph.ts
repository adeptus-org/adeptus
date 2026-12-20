import { type Array as Arr, Effect, HashMap, Option, Schema } from "effect"
import type { DataKey } from "../../core/Ids"
import { CacheStorageError } from "../../core/cache/CacheStorage"
import { affectedFamily, expiryNames } from "../../core/cache/Coherence"
import { queryNameOfTag } from "../../core/query/Key"
import type { AtomicBatch, AtomicStorage } from "./Atomic"
import { addresses } from "./Addresses"
import type { GraphChange } from "./Protocol"

// One row per connected vertex. The two directions are replaced together
// with the value in the same compare-and-set. No row contains a payload.
const Row = /*#__PURE__*/ Schema.fromJsonString(
  /*#__PURE__*/ Schema.Struct({
    inputs: /*#__PURE__*/ Schema.Array(Schema.String),
    consumers: /*#__PURE__*/ Schema.Array(Schema.String),
  }),
)
const decode = /*#__PURE__*/ Schema.decodeUnknownEffect(Row)
const encode = /*#__PURE__*/ Schema.encodeSync(Row)

const value = (name: string) => "v:" + name
const expiry = (name: string) => "e:" + name
const family = (name: string) => "f:" + name
const input = (name: string) => (Option.isSome(queryNameOfTag(name)) ? family(name) : value(name))

/** Follow the graph as it stood before the batch, then attach the new
 * revisions. A cold writer only advances affected families. Exact readers
 * already have the full revision chain and validate it independently. */
export const plan = /*#__PURE__*/ Effect.fnUntraced(function* (
  storage: AtomicStorage["Service"],
  batch: AtomicBatch,
  changes: Arr.NonEmptyReadonlyArray<GraphChange>,
) {
  const keys = addresses(changes[0].partition)
  const rows = new Map<
    string,
    {
      inputs: Set<string>
      readonly prior: ReadonlySet<string>
      readonly consumers: Set<string>
    }
  >()
  const before = new Map<DataKey, string | undefined>()
  const markers = new Set(batch.advance)

  const row = Effect.fnUntraced(function* (id: string) {
    const found = rows.get(id)
    if (found) return found
    const key = keys.graph(id)
    const raw = yield* storage.read(key)
    before.set(key, raw)
    const saved =
      raw === undefined
        ? undefined
        : yield* decode(raw).pipe(Effect.mapError((cause) => new CacheStorageError({ key, operation: "get", cause })))
    const prior = new Set(saved?.inputs)
    const result = { prior, inputs: prior, consumers: new Set(saved?.consumers) }
    rows.set(id, result)
    return result
  })

  // A set doubles as a cycle-safe work queue. A member reaches its family
  // observers without turning the change into an expiry of all siblings.
  let writes = batch.writes
  const affected = new Set<string>()
  for (const { name, kind } of changes) affected.add(kind === "expiry" ? expiry(name) : value(name))
  for (const id of affected) {
    const node = yield* row(id)
    for (const parent of node.consumers) affected.add(parent)
    if (id.startsWith("v:")) {
      const name = id.slice(2)
      // Only the shared graph retires indirect consumers. Advancing their
      // versions also fences old local edges, even for a cold writer.
      const version = keys.version(name)
      if (!HashMap.has(batch.writes, version)) {
        markers.add(version)
        writes = HashMap.set(writes, keys.value(name), undefined)
        writes = HashMap.set(writes, keys.evidence(name), undefined)
      }
      const group = affectedFamily(name)
      if (group !== undefined) {
        markers.add(keys.family(group))
        affected.add(family(group))
      }
    }
  }
  for (const id of affected) {
    const node = yield* row(id)
    node.inputs = new Set()
  }
  for (const { name, proof } of changes) {
    if (!proof) continue
    const id = value(name)
    const node = yield* row(id)
    // Publication cannot invalidate one of its own inputs, even indirectly.
    for (const [key] of proof.reads) {
      const dep = input(key)
      if (affected.has(dep)) return undefined
      node.inputs.add(dep)
    }
    for (const tag of expiryNames(name, proof.tags)) if (tag !== name) node.inputs.add(expiry(tag))
  }
  // Re-adding an existing edge changes the order of the serialized consumers.
  // Only touch reverse rows for edges that actually entered or left the graph.
  for (const id of affected) {
    const { prior, inputs } = yield* row(id)
    for (const dep of prior) if (!inputs.has(dep)) (yield* row(dep)).consumers.delete(id)
    for (const dep of inputs) if (!prior.has(dep)) (yield* row(dep)).consumers.add(id)
  }
  let checks = batch.checks
  for (const [id, node] of rows) {
    const key = keys.graph(id)
    const previous = before.get(key)
    const next =
      node.inputs.size || node.consumers.size
        ? encode({ inputs: [...node.inputs], consumers: [...node.consumers] })
        : undefined
    checks = HashMap.set(checks, key, previous)
    if (next !== previous) writes = HashMap.set(writes, key, next)
  }
  // A concurrent edge registration may require a new plan. Never rebase
  // the application reads or repeat a callback or codec.
  const changed = Effect.map(
    Effect.findFirst(before, ([key, was]) => Effect.map(storage.read(key), (now) => now !== was)),
    Option.isSome,
  )
  return { batch: { checks, writes, advance: [...markers] }, changed }
})
