import { Array as Arr, Boolean as Bool, Match, Option, Schema } from "effect"

/**
 * Shorten long IDs only in display labels, keeping the full values on the original event.
 *
 * An id of letters, digits, `_` and `-` longer than `head + tail + 4` keeps its first
 * `head` and last `tail` characters around an ellipsis. Anything else is returned as is.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const shortenId = (value: string, head = 4, tail = 4): string =>
  Bool.match(value.length > head + tail + 4 && /^[a-zA-Z0-9_-]+$/.test(value), {
    onFalse: () => value,
    onTrue: () => `${value.slice(0, head)}…${value.slice(-tail)}`,
  })

/**
 * One piece of an address as the timeline draws it, marked when it is a shortened id.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface HrefSegment {
  readonly text: string
  readonly isId: boolean
}

const plain = (text: string): HrefSegment => ({ text, isId: false })
const segment = (part: string): HrefSegment =>
  Bool.match(part.length >= 16 && /^[a-f0-9-]+$/i.test(part), {
    onFalse: () => plain(part),
    onTrue: () => ({ text: shortenId(part, 8, 4), isId: true }),
  })

/**
 * Splits an address into its path segments, separators and query, shortening the
 * segments that look like ids (16 or more hex digits and dashes).
 *
 * @since 0.1.0
 * @category DevTools
 */
export const formatHrefSegments = (href: string): ReadonlyArray<HrefSegment> => {
  const start = Option.liftPredicate(href.indexOf("?"), (index) => index >= 0)
  const pathname = href.slice(0, Option.getOrUndefined(start))
  const path = Arr.intersperse(pathname.split("/").map(segment), plain("/"))
  const search = Option.toArray(start).map((index) => plain(href.slice(index)))
  return Arr.match([...path.filter(({ text }) => text.length > 0), ...search], {
    onEmpty: () => [plain("/")],
    onNonEmpty: (parts) => parts,
  })
}

/**
 * A cache key as the timeline shows it: a name and its arguments as chips.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface ReadableKey {
  readonly name: string
  readonly chips: ReadonlyArray<string>
}

const decodeArgs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))
const formatArgument = Match.type<Schema.Json>().pipe(
  Match.when(Match.string, (value) => shortenId(value)),
  Match.orElse((value) => JSON.stringify(value)),
)

/**
 * Reads a cache key for display: a `query:` key gives its query's name and one chip per
 * argument.
 *
 * Only query keys encode arguments. Route and application-defined keys stay literal.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const parseReadableKey = (key: string): ReadableKey =>
  Bool.match(key.startsWith("query:"), {
    onFalse: (): ReadableKey => ({ name: key, chips: [] }),
    onTrue: (): ReadableKey => {
      const query = key.slice("query:".length)
      const split = Option.orElse(
        Option.liftPredicate(query.indexOf(":{"), (index) => index >= 0),
        () => Option.liftPredicate(query.indexOf(":"), (index) => index >= 0),
      )
      const name = query.slice(0, Option.getOrUndefined(split))
      const args = Option.flatMap(split, (index) => decodeArgs(query.slice(index + 1)))
      return {
        name: name.slice(name.lastIndexOf("/") + 1),
        chips: Option.match(args, {
          onNone: () => [],
          onSome: (values) => Object.entries(values).map(([k, value]) => `${k} ${formatArgument(value)}`),
        }),
      }
    },
  })

const seconds = (ms: number) => {
  const secs = ms / 1000
  const precision = Bool.match(secs < 10, { onTrue: () => 2, onFalse: () => 1 })
  return secs.toFixed(precision).replace(/\.?0+$/, "") + "s"
}

/**
 * Formats a duration in milliseconds for a label: `0`, `0.4ms`, `12ms`, `1.25s`.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const formatMs = Match.type<number>().pipe(
  Match.when(0, () => "0"),
  Match.when(
    (ms) => ms > 0 && ms < 1,
    (ms) => `${ms.toFixed(1)}ms`,
  ),
  Match.when(
    (ms) => ms < 1000,
    (ms) => `${Math.round(ms)}ms`,
  ),
  Match.orElse(seconds),
)

/** Keep submillisecond phases readable without rounding a small positive sample to zero. */
export const serverMillis = (ms: number) => (ms > 0 && ms < 0.001 ? "<0.001ms" : `${Number(ms.toFixed(3))}ms`)
