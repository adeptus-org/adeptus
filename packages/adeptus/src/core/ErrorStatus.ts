/**
 * The HTTP status a declared error answers with: the `httpApiStatus` its schema
 * carries, the annotation Effect's own `HttpApiSchema.status` and `HttpApiError`
 * classes use. Documents, query endpoints and form actions all read it here, so an
 * error answers with one status wherever it is met. The annotation's type is declared
 * with the errors (`./errors`), whose declarations every app's types load.
 */
import { Array as Arr, Option, Schema, SchemaAST } from "effect"
import { InvalidDeclaration } from "./errors"

/** The status of a declared error whose schema names none. */
export const UNANNOTATED_STATUS = 422

const KEY = "httpApiStatus"

type Annotations = Schema.Annotations.Annotations
type Said = Option.Option<Annotations>

const said = (annotations: Annotations | undefined): Said =>
  Option.filter(Option.fromUndefinedOr(annotations), (found) => KEY in found)

/** The last check that says a status, a group's own checks included. */
const inChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): Said =>
  Arr.findFirst(Arr.reverse(checks), (check) =>
    Option.orElse(said(check.annotations), () =>
      check._tag === "FilterGroup" ? inChecks(check.checks) : Option.none(),
    ),
  )

/** What a node itself says, read as Effect's HttpApi reads it: its last check that
 * says one, then the node, then the key it annotates. An explicit `undefined` says none. */
const ownStatus = (ast: SchemaAST.AST): Option.Option<unknown> =>
  Option.match(
    Option.orElse(inChecks(ast.checks ?? []), () => said(ast.annotations)),
    {
      onSome: (annotations) => Option.fromUndefinedOr(annotations[KEY]),
      onNone: () => Option.fromUndefinedOr(ast.context?.annotations?.[KEY]),
    },
  )

/** The nodes a status is read from: the schema, a union's members, a suspended schema's own. */
const branches = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types : SchemaAST.isSuspend(ast) ? [ast.thunk()] : []

const holds = (ast: SchemaAST.AST, value: unknown) => Schema.is(Schema.make<Schema.Top>(ast))(value)

/** The most specific status said for a value: the union member it is, before the union. */
const statusAt = (ast: SchemaAST.AST, value: unknown): Option.Option<unknown> =>
  Option.orElse(
    Arr.findFirst(branches(ast), (member) => (holds(member, value) ? statusAt(member, value) : Option.none<unknown>())),
    () => ownStatus(ast),
  )

/** Whether a status may answer a declared error: a client or server error. */
const isErrorStatus = /*#__PURE__*/ Schema.is(
  /*#__PURE__*/ Schema.Int.check(/*#__PURE__*/ Schema.isBetween({ minimum: 400, maximum: 599 })),
)

/**
 * The status a failure answers with, if its schema declares it: the `httpApiStatus` of
 * the member it is (or of the schema), else 422. None for a failure the schema does
 * not declare, which is the server's error (500).
 */
export const declaredStatus = (schema: Schema.Top, error: unknown): Option.Option<number> =>
  Schema.is(schema)(error)
    ? Option.some(Option.getOrElse(Option.filter(statusAt(schema.ast, error), isErrorStatus), () => UNANNOTATED_STATUS))
    : Option.none()

/** Each status a schema says where `declaredStatus` reads one, each node once. */
const statuses = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): ReadonlyArray<unknown> => {
  if (seen.has(ast)) return []
  seen.add(ast)
  return [...Option.toArray(ownStatus(ast)), ...branches(ast).flatMap((member) => statuses(member, seen))]
}

/**
 * Refuses, where the app declares it, an error schema whose `httpApiStatus` is not an
 * integer from 400 to 599: `InvalidDeclaration` (`invalid-error-status`).
 */
export const checkErrorStatus = (schema: Schema.Top, api: InvalidDeclaration["api"], subject: string): void => {
  if (!statuses(schema.ast, new Set()).every(isErrorStatus))
    throw new InvalidDeclaration({ api, reason: "invalid-error-status", subject })
}
