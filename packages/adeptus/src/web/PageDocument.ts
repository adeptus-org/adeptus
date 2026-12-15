import { Option, Predicate } from "effect"

const isDocument = (value: unknown): value is Document =>
  Predicate.hasProperty(value, "nodeType") && value.nodeType === 9

/** The page's own document, where there is one: none on a server. The one place the
 * web reads the global scope for it; everything else asks for the `Dom` service. */
export const pageDocument = (): Option.Option<Document> => {
  const found: unknown = Reflect.get(globalThis, "document")
  return Option.liftPredicate(found, isDocument)
}
