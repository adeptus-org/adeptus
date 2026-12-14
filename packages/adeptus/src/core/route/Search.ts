import { Array as Arr, Effect, Option, Record as Rec, Schema, SchemaAST, Tuple } from "effect"
import { InvalidSearch } from "../errors"
import { addressFields, addressIssues, type SearchSchema, type Values } from "./Schemas"

/** A URL omits undefined values. Only required keys need them restored.
 * Optional keys stay absent so the codec can apply its own defaults. */
export const searchDecoder = (path: string, search: SearchSchema | undefined):
  (params: URLSearchParams) => Effect.Effect<Values, InvalidSearch> =>
  Option.match(Option.fromUndefinedOr(search), {
    onNone: () => () => Effect.succeed({}),
    onSome: (schema) => {
      const decode = Schema.decodeUnknownEffect(schema, { errors: "all" })
      const required = Rec.toEntries(schema.fields)
        .filter(([, field]) => !SchemaAST.isOptional(SchemaAST.toEncoded(field.ast)))
        .map(([name]) => Tuple.make(name, undefined))

      // The first occurrence of a key wins. The codec decides which values are valid.
      return (params) => Effect.mapError(
        decode(addressFields([...required, ...Arr.reverse(params)])),
        (error) => new InvalidSearch({ path, ...addressIssues(error, schema.fields) }),
      )
    },
  })
