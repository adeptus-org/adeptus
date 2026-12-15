import { Option, Schema, SchemaGetter } from "effect"

// The request headers the server reads as lists (RFC 9110 §5.6.1), decoded with
// Schema: a header that is missing, or does not decode, lists nothing.

/** Each member of a comma-separated list, trimmed; empty members are left out. */
const members = (text: string) =>
  text
    .split(",")
    .map((member) => member.trim())
    .filter((member) => member !== "")

const listOf = (member: (text: string) => string) =>
  Schema.String.pipe(
    Schema.decodeTo(Schema.Array(Schema.String), {
      decode: SchemaGetter.transform((text: string) => members(text).map(member)),
      encode: SchemaGetter.transform((items: ReadonlyArray<string>) => items.join(", ")),
    }),
  )

/** The media types an `Accept` header asks for, without their parameters (`;q=0.9`)
 * and lower-cased: a media type is case-insensitive (RFC 9110 §8.3.1). */
export const Accept = listOf((range) => (range.split(";")[0] ?? "").trim().toLowerCase())

/** The entity tags an `If-None-Match` header names, as it compares them, weakly
 * (RFC 9110 §13.1.2): a weak tag's `W/` is left out. `*` stays as it is. */
export const IfNoneMatch = listOf((tag) => tag.replace(/^W\//, ""))

/** What a request's header lists, by the schema of that header. */
export const listed = (schema: typeof Accept, value: string | null): ReadonlyArray<string> =>
  Option.getOrElse(Schema.decodeUnknownOption(schema)(value), (): ReadonlyArray<string> => [])
