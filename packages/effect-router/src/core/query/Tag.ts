import { Effect, Exit, Match, Option, Schema } from "effect"
import { synchronousExit } from "../effect/synchronous"
import { InvalidQueryArgs } from "../errors"
import { canonical } from "./Key"
import type { ArgsSchema, NoServices } from "./Types"

/**
 * A typed cache tag produced by `Query.tag(...)`. Branded so plain strings cannot be
 * mixed up with tags in `Query.define({ tags })`, `Route.define({ tags })`, or an
 * action's `invalidates`, and prefixed with `tag:` so it never collides with cache keys
 * or per-query tags (`query:…`).
 */
export const QueryTag = Schema.String.pipe(Schema.brand("QueryTag"))
export type QueryTag = typeof QueryTag.Type

/**
 * A parameterized tag factory created by `Query.tag(name, argsSchema)`: produces
 * canonically encoded `QueryTag` values for a group/prefix of arguments (e.g.
 * `projectTag({ id })`), plus `.all` for every entry under `name`.
 */
export interface ParameterizedTag<Args> {
  /** Builds a canonical `QueryTag` synchronously (throws `InvalidQueryArgs` if encoding fails). */
  (args: Args): QueryTag
  /** The base tag matching every entry under this tag name (no arguments). */
  readonly all: QueryTag
  /** Effectful construction exposing `InvalidQueryArgs` in the error channel. */
  readonly make: (args: Args) => Effect.Effect<QueryTag, InvalidQueryArgs>
}

const makeTag = Schema.decodeSync(QueryTag)
const tagPrefix = (name: string): QueryTag => makeTag(`tag:${name}`)

/**
 * Declares a typed cache tag with identity:
 *
 * ```ts
 * // Simple tag:
 * export const projectsTag = Query.tag("projects")
 *
 * // Parameterized tag (group / prefix invalidation validated by Schema):
 * export const projectTag = Query.tag("project", { id: ProjectId })
 * // projectTag({ id }) -> QueryTag ("tag:project:{\"id\":\"...\"}")
 * // projectTag.all     -> QueryTag ("tag:project")
 * ```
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
  const codec: NoServices = Match.value<NoServices | Readonly<Record<PropertyKey, NoServices>>>(argsSchema).pipe(
    Match.when(Schema.isSchema, (c): NoServices => c as NoServices),
    Match.orElse((fields): NoServices => Schema.Struct(fields as Readonly<Record<string, NoServices>>)),
  )
  const encodeJson = Schema.encodeUnknownEffect(Schema.toCodecJson(codec))
  const make = (args: ArgsSchema<Args>["Type"]): Effect.Effect<QueryTag, InvalidQueryArgs> =>
    encodeJson(args).pipe(
      Effect.mapError((error) => new InvalidQueryArgs({ query: name, issue: error.message })),
      Effect.flatMap((encoded) =>
        Option.match(canonical(encoded), {
          onNone: () => Effect.fail(new InvalidQueryArgs({ query: name, issue: "not JSON" })),
          onSome: (text) => Effect.succeed(makeTag(`${base}:${text}`)),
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
