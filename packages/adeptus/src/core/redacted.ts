import { Match, Option, Predicate, Schema, SchemaAST } from "effect"

/** A `Schema.Redacted` node: a declaration whose representation says so. */
const isRedactedAST = (ast: SchemaAST.AST): boolean =>
  ast._tag === "Declaration" &&
  Option.exists(
    Option.liftPredicate(ast.annotations?.representation, Predicate.hasProperty("id")),
    (representation) => representation.id === "effect/schema/Redacted",
  )

const known = new WeakMap<SchemaAST.AST, boolean>()

/** Whether a node, or anything it is made of, is redacted: each node is visited once,
 * so a schema that holds itself ends. */
const visiting = (seen: Set<SchemaAST.AST>) => {
  const visit = (node: SchemaAST.AST): boolean => {
    if (seen.has(node)) return false
    seen.add(node)
    return isRedactedAST(node) || (node.encoding ?? []).some((link) => visit(link.to)) || inside(node)
  }
  /** What a node is made of, by its kind: a kind that holds nothing holds no secret. */
  const inside: (node: SchemaAST.AST) => boolean = (node) =>
    Match.value(node).pipe(
      Match.tag(
        "Objects",
        (objects) =>
          objects.propertySignatures.some((property) => visit(property.type)) ||
          objects.indexSignatures.some((index) => visit(index.parameter) || visit(index.type)),
      ),
      Match.tag("Arrays", (arrays) => arrays.elements.some(visit) || arrays.rest.some(visit)),
      Match.tag("Union", (union) => union.types.some(visit)),
      Match.tag("Suspend", (suspended) => visit(suspended.thunk())),
      Match.tag("Declaration", (declaration) => declaration.typeParameters.some(visit)),
      Match.orElse(() => false),
    )
  return visit
}

/**
 * Whether a schema declares a `Schema.Redacted` anywhere: in a field, an element, a
 * union's member, a declaration's parameter (`Option`, `ReadonlyMap`), a suspended
 * schema or a transformation's encoded side. A check of the schema, not of a value:
 * what it holds is a secret, whatever this one value carries. What says so never
 * leaves a server's render (`effect/ui` keeps the same rule for its state).
 */
export const holdsRedacted = (schema: Schema.Top): boolean =>
  Option.getOrElse(Option.fromNullishOr(known.get(schema.ast)), () => {
    const holds = visiting(new Set())(schema.ast)
    known.set(schema.ast, holds)
    return holds
  })
