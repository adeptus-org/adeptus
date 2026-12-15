import { Array as Arr, Effect, Option, Record as Rec, Schema, SchemaAST, Tuple } from "effect"
import { InvalidSearch } from "../errors"
import { addressFields, addressIssues, type SearchSchema, type Values } from "./Schemas"

/** Whether a field is written as a list: its form in the URL is an array
 * (`Schema.Array(Schema.String)`, optional or not), one value per repetition of its name. */
const isRepeated = (field: Schema.Top): boolean => {
  const encoded = SchemaAST.toEncoded(field.ast)
  return SchemaAST.isArrays(encoded) || (SchemaAST.isUnion(encoded) && encoded.types.some(SchemaAST.isArrays))
}

/** The names of the fields of these schemas that are written as lists. */
export const repeatedFields = (schemas: ReadonlyArray<SearchSchema>): ReadonlySet<string> =>
  new Set(
    schemas.flatMap((schema) =>
      Rec.toEntries(schema.fields)
        .filter(([, field]) => isRepeated(field))
        .map(([name]) => name),
    ),
  )

/** A URL omits undefined values. Only required keys need them restored, and a required
 * list with no value in the URL is empty. Optional keys stay absent so the codec can
 * apply its own defaults. */
export const searchDecoder = (
  path: string,
  search: SearchSchema | undefined,
): ((params: URLSearchParams) => Effect.Effect<Values, InvalidSearch>) =>
  Option.match(Option.fromUndefinedOr(search), {
    onNone: () => () => Effect.succeed({}),
    onSome: (schema) => {
      const decode = Schema.decodeUnknownEffect(schema, { errors: "all" })
      const repeated = repeatedFields([schema])
      const required = Rec.toEntries(schema.fields)
        .filter(([, field]) => !SchemaAST.isOptional(SchemaAST.toEncoded(field.ast)))
        .map(([name]) => Tuple.make(name, repeated.has(name) ? Arr.empty<string>() : undefined))

      // A list field takes every value of its name, in order. Any other field takes the
      // first. The codec decides which values are valid.
      return (params) => {
        const single = Arr.reverse(params).filter(([name]) => !repeated.has(name))
        const lists = [...repeated].flatMap((name) =>
          Arr.match(params.getAll(name), { onEmpty: () => [], onNonEmpty: (values) => [Tuple.make(name, values)] }),
        )
        return Effect.mapError(
          decode(addressFields<unknown>([...required, ...single, ...lists])),
          (error) => new InvalidSearch({ path, ...addressIssues(error, schema.fields) }),
        )
      }
    },
  })
