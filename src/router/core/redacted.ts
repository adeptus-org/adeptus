import { Predicate, Schema, SchemaAST } from "effect"

/** A `Schema.Redacted` node: a declaration whose representation says so. */
const isRedactedAST = (ast: SchemaAST.AST): boolean => {
  if (ast._tag !== "Declaration") return false
  const representation = ast.annotations?.representation
  return Predicate.hasProperty(representation, "id") && representation.id === "effect/schema/Redacted"
}

const known = new WeakMap<SchemaAST.AST, boolean>()

/**
 * Whether a schema declares a `Schema.Redacted` anywhere: in a field, an element, a
 * union's member, a declaration's parameter (`Option`, `ReadonlyMap`), a suspended
 * schema or a transformation's encoded side. A check of the schema, not of a value:
 * what it holds is a secret, whatever this one value carries. What says so never
 * leaves a server's render (`effect/ui` keeps the same rule for its state).
 */
export const holdsRedacted = (schema: Schema.Top): boolean => {
  const ast = schema.ast
  const cached = known.get(ast)
  if (cached !== undefined) return cached
  const seen = new Set<SchemaAST.AST>()
  const visit = (node: SchemaAST.AST): boolean => {
    if (seen.has(node)) return false
    seen.add(node)
    if (isRedactedAST(node)) return true
    if (node.encoding?.some((link) => visit(link.to))) return true
    switch (node._tag) {
      case "Objects":
        return node.propertySignatures.some((property) => visit(property.type)) ||
          node.indexSignatures.some((index) => visit(index.parameter) || visit(index.type))
      case "Arrays":
        return node.elements.some(visit) || node.rest.some(visit)
      case "Union":
        return node.types.some(visit)
      case "Suspend":
        return visit(node.thunk())
      case "Declaration":
        return node.typeParameters.some(visit)
      default:
        return false
    }
  }
  const holds = visit(ast)
  known.set(ast, holds)
  return holds
}
