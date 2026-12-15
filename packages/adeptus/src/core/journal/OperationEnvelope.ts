import { Option } from "effect"
import { identity } from "effect/Function"
import { Active, currentOperation, within, type Operation, type Within } from "./OperationContext"

// Publications may be drawn or consumed by a different fiber. Only the
// envelope carries the link. Spreads, JSON and application values do not.
const marker = Symbol("adeptus/journal/operation")
const marked = (value: object): value is { readonly [marker]: Operation } => Object.hasOwn(value, marker)

export const operationOf = (envelope: object) =>
  Option.getOrUndefined(Option.map(Option.liftPredicate(envelope, marked), (value) => value[marker]))

/** Stamp a fresh plain record before publication, leaving the input untouched. */
export const stampOperation = <A extends object>(envelope: A, operation: Operation | undefined): A =>
  Option.match(Option.fromUndefinedOr(operation), {
    onNone: () => envelope,
    onSome: (value) => Object.defineProperty({ ...envelope }, marker, { value }),
  })

export const carryOperation = <A extends object>(envelope: A): A => stampOperation(envelope, currentOperation())

export const transferOperation = <A extends object>(source: object, envelope: A): A =>
  stampOperation(envelope, operationOf(source))

/** Hydration belongs to the original startup even if history has moved on. */
export const resumeStartup = (router: object): Within =>
  Option.match(Option.fromUndefinedOr(operationOf(router)), {
    onNone: () => identity,
    onSome: (operation) => within(Active.Operation({ operation })),
  })
