import { Boolean as Bool, Effect, Option, Ref } from "effect"
import { random } from "effect/encoding/Hex"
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
  readonly resume: (operation: Operation | undefined) => Within
  readonly expiration: (message: object) => Effect.Effect<Operation | undefined>
  readonly refresh: (batch: Batch) => Effect.Effect<During>
}

const untracked = Effect.succeed<During>(() => identity)
const disabled: Operations = {
  startup: undefined,
  current: Effect.succeed(undefined),
  start: identity,
  load: () => identity,
  resume: () => identity,
  expiration: () => Effect.succeed(undefined),
  refresh: () => untracked,
}

/** Journals can be shared by multiple routers. Give each writer its own
 * namespace and counter without consuming the application's Random service. */
const make = Effect.fnUntraced(function*(): Effect.fn.Return<Operations> {
  const prefix = `${random(16)}.`
  const sequence = yield* Ref.make(0)
  const create = (parentIds: Operation["parentIds"]) =>
    Effect.map(Ref.updateAndGet(sequence, n => n + 1), n =>
      Object.freeze({ operationId: `${prefix}${n}`, parentIds: Object.freeze(parentIds) }))
  const owns = (operation: Operation) => operation.operationId.startsWith(prefix)
  const local: Local = operation => Option.filter(Option.fromUndefinedOr(operation), owns)
  const active = Effect.map(Current, parent => Option.filter(parent, link => owns(link.operation)))
  const child = (parent: Option.Option<Operation>) => create(Option.toArray(Option.map(parent, link => link.operationId)))
  const ordinary = (operation: Operation) => within(Active.Operation({ operation }))
  const startChild = (parent: Option.Option<Active>): Within => work =>
    Effect.flatMap(child(Option.map(parent, link => link.operation)), operation => ordinary(operation)(work))

  return {
    startup: yield* create([]),
    current: Effect.map(active, parent => Option.getOrUndefined(parent)?.operation),
    start: work => Effect.flatMap(active, parent => startChild(parent)(work)),
    // The matching loader and the delivery of its answer share one operation.
    // A nested loader for another key still gets a child of its own.
    load: key => work => Effect.flatMap(active, parent =>
      Bool.match(Option.exists(Option.filter(parent, Active.$is("RefreshRead")), read => read.key === key), {
        onTrue: () => work,
        onFalse: () => startChild(parent)(work),
      })),
    resume: operation => Option.match(local(operation), { onNone: () => identity, onSome: ordinary }),
    expiration: message => Effect.suspend(() => child(local(operationOf(message)))),
    refresh: makeRefresh(local, create),
  }
})

/** Disabled writers neither allocate IDs nor install fiber contexts. */
export const operations = (enabled: boolean): Effect.Effect<Operations> =>
  Bool.match(enabled, { onFalse: () => Effect.succeed(disabled), onTrue: make })
