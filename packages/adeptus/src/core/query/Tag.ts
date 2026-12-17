import { argumentCodec } from "./Arguments"
import { Array as Arr, Effect, Exit, Option, Schema } from "effect"
import { synchronousExit } from "../effect/synchronous"
import { InvalidQueryArgs } from "../errors"
import { canonical } from "./Key"
import type { ArgsSchema, NoServices } from "./Types"

/**
 * A typed cache tag produced by `Query.tag(...)`. Branded so plain strings cannot be
 * mixed up with tags in `Query.define({ tags })`, `Route.define({ tags })`, or an
 * action's `invalidates`, and prefixed with `tag:` so it never collides with cache keys
 * or per-query tags (`query-family:…`).
 *
 * @since 0.1.0
 * @category Data
 */
export const QueryTag = /*#__PURE__*/ Schema.String.pipe(/*#__PURE__*/ Schema.brand("QueryTag"))
export type QueryTag = typeof QueryTag.Type

/**
 * A parameterized tag factory created by `Query.tag(name, argsSchema)`: produces
 * canonically encoded `QueryTag` values for a group of arguments (e.g.
 * `projectTag({ id })`), plus `.all` for every entry tagged with any of them.
 *
 * @since 0.1.0
 * @category Data
 */
export interface ParameterizedTag<Args> {
  /** Builds a canonical `QueryTag` synchronously (throws `InvalidQueryArgs` if encoding fails). */
  (args: Args): QueryTag
  /** The base tag: expiring it expires every entry tagged with this tag, whatever its
   * arguments (`projectTag.all` covers `projectTag({ id })`). */
  readonly all: QueryTag
  /** Effectful construction exposing `InvalidQueryArgs` in the error channel. */
  readonly make: (args: Args) => Effect.Effect<QueryTag, InvalidQueryArgs>
}

const makeTag = /*#__PURE__*/ Schema.decodeSync(QueryTag)
const tagPrefix = (name: string): QueryTag => makeTag(`tag:${name}`)

/** What separates a tag's levels: a parameterized tag is its base, this, then its arguments. */
const level = "#"

/** A name and each prefix of it up to a `#`: the groups it belongs to. An entry
 * answers to each group of its key, and to each group of its tags: one tagged
 * `projectTag({ id })` answers to `projectTag.all` too. */
export const levelsOf = (name: string): ReadonlyArray<string> => {
  const parts = name.split(level)
  return parts.map((_, i) => parts.slice(0, i + 1).join(level))
}

/** The tags an entry answers to: those its declaration names, and the groups of each. */
export const withGroups =
  <T>(declared: (args: T) => ReadonlyArray<string>) =>
  (args: T): ReadonlyArray<QueryTag> =>
    Arr.dedupe(declared(args).flatMap(levelsOf)).map((name) => makeTag(name))

/**
 * Declares a typed cache tag with identity:
 *
 * ```ts
 * // Simple tag:
 * export const projectsTag = Query.tag("projects")
 *
 * // Parameterized tag (group / prefix invalidation validated by Schema):
 * export const projectTag = Query.tag("project", { id: ProjectId })
 * // projectTag({ id }) -> QueryTag ("tag:project#{\"id\":\"...\"}")
 * // projectTag.all     -> QueryTag ("tag:project"): every entry tagged projectTag(…)
 * ```
 *
 * @since 0.1.0
 * @category Data
 */
export function tag(name: string): QueryTag
export function tag<const Args extends NoServices | Readonly<Record<PropertyKey, NoServices>>>(
  name: string,
  args: Args,
): ParameterizedTag<ArgsSchema<Args>["Type"]>
export function tag<const Args extends NoServices | Readonly<Record<PropertyKey, NoServices>>>(
  name: string,
  argsSchema?: Args,
): QueryTag | ParameterizedTag<ArgsSchema<Args>["Type"]> {
  const base = tagPrefix(name)
  if (argsSchema === undefined) return base
  const codec = argumentCodec(argsSchema)
  const encodeJson = Schema.encodeUnknownEffect(Schema.toCodecJson(codec))
  const make = (args: ArgsSchema<Args>["Type"]): Effect.Effect<QueryTag, InvalidQueryArgs> =>
    encodeJson(args).pipe(
      Effect.mapError((error) => new InvalidQueryArgs({ query: name, issue: error.message })),
      Effect.flatMap((encoded) =>
        Option.match(canonical(encoded), {
          onNone: () => Effect.fail(new InvalidQueryArgs({ query: name, issue: "not JSON" })),
          onSome: (text) => Effect.succeed(makeTag(`${base}${level}${text}`)),
        }),
      ),
    )
  const build = (args: ArgsSchema<Args>["Type"]): QueryTag =>
    Exit.match(synchronousExit(make(args)), {
      onSuccess: (value) => value,
      onFailure: (cause) => {
        throw new InvalidQueryArgs({ query: name, issue: String(cause) })
      },
    })
  return Object.assign(build, { all: base, make })
}
