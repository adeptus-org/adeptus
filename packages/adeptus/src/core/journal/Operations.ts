import { Boolean as Bool, Effect, Option, Ref } from "effect"
import { WebCrypto } from "effect/crypto/WebCrypto"
import { encode } from "effect/encoding/Hex"
import { identity } from "effect/Function"
import type { DataKey } from "../Ids"
import { Active, Current, within, type Operation, type Within } from "./OperationContext"
import { operationOf } from "./OperationEnvelope"
import { makeRefresh, type During } from "./RefreshOperations"
import type { Batch, Local } from "./RefreshParents"

export type { Batch, Expiration } from "./RefreshParents"

export interface Operations {
  readonly startup: Operation | undefined
  readonly current: Effect.Effect<Operation | undefined>
  readonly start: Within
  readonly load: (key: DataKey) => Within
  readonly join: (producer: Operation | undefined) => Within
  readonly resume: (operation: Operation | undefined) => Within
  readonly expiration: (message: object) => Effect.Effect<Operation | undefined>
  readonly refresh: (batch: Batch) => Effect.Effect<During>
}

const untracked = /*#__PURE__*/ Effect.succeed<During>(() => identity)
const disabled: Operations = {
  startup: undefined,
  current: /*#__PURE__*/ Effect.succeed(undefined),
  start: identity,
  load: () => identity,
  resume: () => identity,
  join: () => identity,
  expiration: () => Effect.succeed(undefined),
  refresh: () => untracked,
}

/** A recording may contain several routers. Allocate a namespace once per
 * writer, independently of any random seed used by the application. */
const make = /*#__PURE__*/ Effect.fnUntraced(function* (): Effect.fn.Return<Operations> {
  const crypto = yield* WebCrypto
  const prefix = encode(crypto.getRandomValues(new Uint8Array(12)))
  const sequence = yield* Ref.make(0)
  // Only the original in-memory link can resume this writer's fiber context.
  // The public event keeps the ID and parents when it spreads the link.
  const owner = Symbol("adeptus/journal/writer")
  const owns = (operation: Operation) => Object.hasOwn(operation, owner)
  const create = (parentIds: Operation["parentIds"]) =>
    Effect.map(
      Ref.updateAndGet(sequence, (n) => n + 1),
      (n) => {
        const link = { operationId: `${prefix}.${n}`, parentIds: Object.freeze(parentIds) }
        return Object.freeze(Object.defineProperty(link, owner, { value: true }))
      },
    )
  const local: Local = (operation) => Option.filter(Option.fromUndefinedOr(operation), owns)
  const active = Effect.map(Current, (parent) => Option.filter(parent, (link) => owns(link.operation)))
  const child = (parent: Option.Option<Operation>) =>
    create(Option.toArray(Option.map(parent, (link) => link.operationId)))
  const ordinary = (operation: Operation) => within(Active.Operation({ operation }))
  const startChild =
    (parent: Option.Option<Active>): Within =>
    (work) =>
      Effect.flatMap(child(Option.map(parent, (link) => link.operation)), (operation) => ordinary(operation)(work))

  return {
    startup: yield* create([]),
    current: Effect.map(active, (parent) => Option.getOrUndefined(parent)?.operation),
    start: (work) => Effect.flatMap(active, (parent) => startChild(parent)(work)),
    // The matching loader and the delivery of its answer share one operation.
    // A nested loader for another key still gets a child of its own.
    load: (key) => (work) =>
      Effect.flatMap(active, (parent) =>
        Bool.match(
          Option.exists(Option.filter(parent, Active.$is("RefreshRead")), (read) => read.key === key),
          {
            onTrue: () => work,
            onFalse: () => startChild(parent)(work),
          },
        ),
      ),
    join: (producer) => (work) =>
      Effect.gen(function* () {
        const reader = yield* active
        const parents = new Set<string>()
        if (Option.isSome(reader)) parents.add(reader.value.operation.operationId)
        if (producer && owns(producer)) parents.add(producer.operationId)
        return yield* ordinary(yield* create([...parents]))(work)
      }),
    resume: (operation) => Option.match(local(operation), { onNone: () => identity, onSome: ordinary }),
    expiration: (message) => Effect.suspend(() => child(local(operationOf(message)))),
    refresh: makeRefresh(local, create),
  }
})

/** Disabled writers neither allocate IDs nor install fiber contexts. */
export const operations = (enabled: boolean): Effect.Effect<Operations> =>
  Bool.match(enabled, { onFalse: () => Effect.succeed(disabled), onTrue: make })
