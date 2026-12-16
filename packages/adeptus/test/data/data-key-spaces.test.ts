import { Cause, Effect, Result, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, QueryKeyDefect, ReservedDataKey, Route } from "../../src"
import { entryKey } from "../../src/core/query/Key"
import { queryNameOfKey, queryNameOfTag } from "../../src/core/query/Key"

// Query entries, tags, a route's address and a key a route names itself never share a
// name, whatever the app calls its routes, queries and keys.

const url = (path: string) => new URL(path, "https://app.test")

it("keys a route's address apart from tags and queries, whatever the route is called", () => {
  const tagged = Route.define({ id: "tag", load: () => Effect.succeed("tagged") })
  const queried = Route.define({ id: "query", load: () => Effect.succeed("queried") })
  const projects = Query.tag("/projects")
  const tagKey = tagged.cacheKey({ params: {}, url: url("/projects") }).name
  const queryKey = queried.cacheKey({ params: {}, url: url("/projects") }).name
  expect(tagKey).not.toBe(projects)
  expect(queryNameOfKey(queryKey)._tag).toBe("None")
  expect(queryNameOfTag(queryKey)._tag).toBe("None")
})

it.effect("refuses a key a route names itself in the space of query entries, tags or addresses", () =>
  Effect.gen(function* () {
    const Project = Query.define("app/Project", {
      args: { id: Schema.String },
      success: Schema.String,
      fetch: ({ id }) => Effect.succeed(id),
    })
    const entry = yield* entryKey(Project.definition, { id: "a" })
    for (const name of [entry, Query.tag("projects"), "route:other:/"]) {
      const route = Route.define({ id: "own", load: { key: () => name, run: () => Effect.succeed("own") } })
      const found = route.cacheKeyResult({ params: {}, url: url("/") })
      if (!Result.isFailure(found)) throw new Error(`Expected ${name} to be refused`)
      expect(found.failure).toBeInstanceOf(QueryKeyDefect)
      const defect = found.failure._tag === "QueryKeyDefect" ? Cause.squash(found.failure.cause) : undefined
      expect(defect).toBeInstanceOf(ReservedDataKey)
      expect(defect).toMatchObject({ routeId: "own", key: name })
    }
    const shared = Route.define({ id: "shared", load: { key: () => "board#2", run: () => Effect.succeed("board") } })
    expect(shared.cacheKey({ params: {}, url: url("/") }).name).toBe("board#2")
  }),
)
