import { Array as Arr, Predicate, Schema } from "effect"
import { validationIssues } from "../errors"

// The schemas a route is declared with: where its errors show, when its URL moves,
// how a link to it is doing, and what its params and query decode to.

/** Values by name: what params and a query decode to before a route types them.
 *
 * @since 0.1.0
 * @category Routing
 */
export const Values = /*#__PURE__*/ Schema.Record(Schema.String, Schema.Unknown)
export type Values = typeof Values.Type

/** A record with no prototype: a key the address gives (`constructor`, say) is only
 * ever one of its own. */
export const addressFields = <A>(entries: Iterable<readonly [string, A]>): Record<string, A> =>
  Object.assign(Object.create(null), Object.fromEntries(entries))

/** The fields a schema's failure names, or all of them when it names none. */
export const addressIssues = (error: Schema.SchemaError, fields: Readonly<Record<string, unknown>>) => {
  const issues = validationIssues(error.issue)
  const keys = [...new Set(issues.map((item) => item.path[0]).filter(Predicate.isString))]
  return { fields: Arr.match(keys, { onEmpty: () => Object.keys(fields), onNonEmpty: (named) => named }), issues }
}

/** Where a failed load is shown: on the link that started it (`origin`), which
 * keeps the user where they are, or on the page it leads to (`destination`).
 *
 * @since 0.1.0
 * @category Routing
 */
export const ErrorPlacement = /*#__PURE__*/ Schema.Literals(["origin", "destination"])
export type ErrorPlacement = typeof ErrorPlacement.Type

/** When the URL moves. `when-ready` waits for the loader (the deferred commit);
 * `immediate` moves it at once and shows the route's loading screen meanwhile.
 * Back, Forward and reload cannot be held, and always wait for the data before
 * they draw, so the scroll position is put back on the page as it will be.
 *
 * @since 0.1.0
 * @category Routing
 */
export const CommitWhen = /*#__PURE__*/ Schema.Literals(["when-ready", "immediate"])
export type CommitWhen = typeof CommitWhen.Type

/** How a link to an address is doing, for the view that shows it.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const LinkStatus = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Idle", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Loading", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", { message: Schema.String }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type LinkStatus = typeof LinkStatus.Type

type SegmentField = Schema.ConstraintCodec<unknown, string> & {
  readonly "~encoded.optionality": "required"
  readonly "~type.optionality": "required"
}

export interface ParamsSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string>>> {
  readonly fields: Readonly<Record<string, SegmentField>>
}

/** A query's fields, each a codec from its text in the URL (`Schema.NumberFromString`,
 * `Schema.optional(Schema.String)`). The first value of each name is decoded; a field
 * whose text is a list (`Schema.Array(Schema.String)`) takes every value of its name,
 * and a link repeats the name for each. Names the schema does not have are ignored.
 * Like the params', it needs no services. */
export interface SearchSchema extends Schema.ConstraintCodec<
  Values,
  Readonly<Record<string, string | ReadonlyArray<string> | undefined>>
> {
  readonly fields: Readonly<Record<string, Schema.Top>>
}

export type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {}
export type DecodedSearch<SS extends SearchSchema | undefined> = SS extends SearchSchema ? SS["Type"] : {}
