import { Boolean as Bool, Context, Effect, Fiber, Option } from "effect"
import { identity } from "effect/Function"
import type { RouterEvent } from "./Event"

type Operation = Required<Pick<RouterEvent, "operationId" | "parentIds">>
type Within = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
export interface Expiration {
  readonly keys: ReadonlyArray<string>
  readonly operation: Operation | undefined
}
export type Batch = ReadonlyArray<Expiration>

interface Active {
  readonly operation: Operation
  readonly refreshKey?: string | undefined
}

const Current = Context.Reference<Active | undefined>("effect-router/journal/Operation", {
  defaultValue: () => undefined,
})

/** Read only at synchronous observation points, while the producing fiber is running. */
const active = (fiber = Fiber.getCurrent()) => fiber && Context.get(fiber.context, Current)
export const currentOperation = (fiber = Fiber.getCurrent()) => active(fiber)?.operation

// The store and the screen cross async boundaries without carrying a fiber.
// Associate the immutable envelope, never a key, timestamp or application value.
// Nothing is added to the cache or state contract, or retained beyond its lifetime.
let carried: WeakMap<object, Operation> | undefined
export const operationOf = (envelope: object) => carried?.get(envelope)
export const stampOperation = <A extends object>(envelope: A, operation: Operation | undefined): A => {
  operation && carried?.set(envelope, operation)
  return envelope
}
export const carryOperation = <A extends object>(envelope: A): A =>
  stampOperation(envelope, carried && currentOperation())
export const transferOperation = <A extends object>(source: object, envelope: A): A =>
  stampOperation(envelope, operationOf(source))

/** The web adapter completes the startup operation on the same router,
 * even if the history has already started deciding a newer screen. */
export const resumeStartup = (router: object): Within => Option.match(Option.fromUndefinedOr(operationOf(router)), {
  onNone: () => identity,
  onSome: (operation) => (work) => Effect.provideService(work, Current, { operation }),
})

export interface Operations {
  readonly startup: Operation | undefined
  readonly current: () => Operation | undefined
  readonly start: Within
  readonly load: (key: string) => Within
  readonly resume: (operation: Operation | undefined) => Within
  readonly expiration: (message: object) => Operation | undefined
  readonly refresh: (batch?: Batch) => (key: string) => Within
}

const disabled: Operations = {
  startup: undefined,
  current: () => undefined,
  start: identity,
  load: () => identity,
  resume: () => identity,
  expiration: () => undefined,
  refresh: () => () => identity,
}

let writer = 0

/** One namespace per router. A disabled writer neither allocates operation IDs
 * nor installs fiber contexts. Forked work inherits the operation naturally. */
export const operations = (enabled: boolean): Operations => Bool.match(enabled, {
  onFalse: () => disabled,
  onTrue: () => {
    carried ??= new WeakMap()
    const prefix = `${++writer}.`
    let next = 0
    const create = (parentIds: ReadonlyArray<string>): Operation => ({ operationId: `${prefix}${++next}`, parentIds })
    const local = (operation: Operation | undefined) =>
      Option.filter(Option.fromUndefinedOr(operation), (link) => link.operationId.startsWith(prefix))
    const current = () => Option.getOrUndefined(local(currentOperation()))
    const child = (parent: Operation | undefined) => create(Option.toArray(Option.map(local(parent), (link) => link.operationId)))
    const resume = (operation: Operation | undefined, refreshKey?: string): Within => Option.match(local(operation), {
      onNone: () => identity,
      onSome: (link) => (work) => Effect.provideService(work, Current, { operation: link, refreshKey }),
    })
    const refresh = (batch: Batch = []) => {
      // Coalesced invalidations have multiple parents only for the exact keys
      // they share. Two disjoint saves in one PubSub drain stay independent.
      const parents = new Map<string, Set<string>>()
      for (const { keys, operation } of batch) {
        for (const link of Option.toArray(local(operation))) {
          for (const key of keys) {
            const ids = parents.get(key) ?? new Set()
            parents.set(key, ids.add(link.operationId))
          }
        }
      }
      const reads = new Map<string, Operation>()
      const owner = current()
      return (key: string) => {
        const read = reads.get(key) ?? Option.match(Option.fromUndefinedOr(parents.get(key)), {
          onNone: () => child(owner),
          onSome: (ids) => create([...ids]),
        })
        reads.set(key, read)
        return resume(read, key)
      }
    }
    const start: Within = (work) => Effect.flatMap(Current, (parent) => resume(child(parent?.operation))(work))
    return {
      startup: create([]),
      current,
      start,
      // A refresh has already allocated the read's ID. Its actual load and
      // the delivery of that answer belong to that same operation.
      load: (key) => (work) => Effect.flatMap(Current, (parent) => Bool.match(
        parent?.refreshKey === key && Option.isSome(local(parent.operation)),
        { onTrue: () => work, onFalse: () => resume(child(parent?.operation))(work) },
      )),
      resume,
      expiration: (message) => child(operationOf(message)),
      refresh,
    }
  },
})
