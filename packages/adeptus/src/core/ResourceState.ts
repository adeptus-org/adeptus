import { Schema } from "effect"
import { LoadError } from "./errors"

/** A resource's state, as a schema, over the schema of its value: its error decodes
 * as a `LoadError`, whose expected error is `unknown`.
 *
 * @since 0.1.0
 * @category Data
 */
export const ResourceState = <A extends Schema.Top>(value: A) =>
  Schema.Union([
    Schema.TaggedStruct("Loading", {}),
    Schema.TaggedStruct("Ready", { value }),
    Schema.TaggedStruct("Failed", { error: LoadError }),
  ])
/** The schema's type, typed by the resource: its value `A`, its loader's error `E`
 * (which no schema of the router's can know).
 *
 * @since 0.1.0
 * @category Data
 */
export type ResourceState<A, E> =
  | typeof ResourceLoading.Type
  | { readonly _tag: "Ready"; readonly value: A }
  | { readonly _tag: "Failed"; readonly error: LoadError<E> }
const ResourceLoading = /*#__PURE__*/ Schema.TaggedStruct("Loading", {})
