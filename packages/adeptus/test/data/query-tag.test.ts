import { Effect, Schema } from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { InvalidQueryArgs, Query } from "../../src"
import * as Store from "../../src/core/store/Store"
import { layerMemory } from "../support/defaults"

const inMemory = <A>(body: Effect.Effect<A, unknown, Store.Store | Store.Ports | Scope.Scope>) =>
  body.pipe(Effect.provide(layerMemory))

describe("Query.tag", () => {
  it.effect("a simple tag invalidates all queries tagged with it", () =>
    inMemory(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const projectsTag = Query.tag("projects")
        const version = { list: 1, count: 10, unrelated: 100 }

        const list = Query.define("query-tag/list", {
          success: Schema.Number,
          staleTime: "1 hour",
          tags: () => [projectsTag],
          fetch: () => Effect.sync(() => version.list),
        })
        const count = Query.define("query-tag/count", {
          success: Schema.Number,
          staleTime: "1 hour",
          tags: () => [projectsTag],
          fetch: () => Effect.sync(() => version.count),
        })
        const unrelated = Query.define("query-tag/unrelated", {
          success: Schema.Number,
          staleTime: "1 hour",
          fetch: () => Effect.sync(() => version.unrelated),
        })

        expect([yield* list.get({}), yield* count.get({}), yield* unrelated.get({})]).toEqual([1, 10, 100])

        version.list = 2
        version.count = 20
        version.unrelated = 200
        yield* store.expire([projectsTag])

        expect([yield* list.get({}), yield* count.get({}), yield* unrelated.get({})]).toEqual([2, 20, 100])
      }),
    ),
  )

  it.effect(
    "a parameterized tag canonicalizes key order, invalidates only matching group entries, and .all invalidates the base tag",
    () =>
      inMemory(
        Effect.gen(function* () {
          const store = yield* Store.Store
          const projectTag = Query.tag("project", { id: Schema.String, org: Schema.String })

          // Canonical key ordering: identical tags regardless of property order.
          const ab = projectTag({ id: "1", org: "a" })
          const ba = projectTag({ org: "a", id: "1" })
          expect(ab).toBe(ba)
          expect(yield* projectTag.make({ id: "1", org: "a" })).toBe(yield* projectTag.make({ org: "a", id: "1" }))

          const state = { a1: 1, a2: 1, b1: 1 }
          const summary = Query.define("query-tag/project-summary", {
            args: { id: Schema.String, org: Schema.String },
            success: Schema.String,
            staleTime: "1 hour",
            tags: ({ id, org }) => [projectTag({ id, org }), projectTag.all],
            fetch: ({ id, org }) => Effect.sync(() => `${org}/${id}:v${state[`${org}${id}` as keyof typeof state]}`),
          })
          const members = Query.define("query-tag/project-members", {
            args: { id: Schema.String, org: Schema.String },
            success: Schema.String,
            staleTime: "1 hour",
            tags: ({ id, org }) => [projectTag({ org, id }), projectTag.all],
            fetch: ({ id, org }) =>
              Effect.sync(() => `members:${org}/${id}:v${state[`${org}${id}` as keyof typeof state]}`),
          })

          expect(yield* summary.get({ id: "1", org: "a" })).toBe("a/1:v1")
          expect(yield* members.get({ id: "1", org: "a" })).toBe("members:a/1:v1")
          expect(yield* summary.get({ id: "2", org: "a" })).toBe("a/2:v1")
          expect(yield* summary.get({ id: "1", org: "b" })).toBe("b/1:v1")

          // Invalidate only (org: "a", id: "1") using reversed key order.
          state.a1 = 2
          state.a2 = 2
          state.b1 = 2
          yield* store.expire([projectTag({ org: "a", id: "1" })])

          expect(yield* summary.get({ id: "1", org: "a" })).toBe("a/1:v2")
          expect(yield* members.get({ id: "1", org: "a" })).toBe("members:a/1:v2")
          // Non-matching entries remain cached.
          expect(yield* summary.get({ id: "2", org: "a" })).toBe("a/2:v1")
          expect(yield* summary.get({ id: "1", org: "b" })).toBe("b/1:v1")

          // .all invalidates every entry tagged with the base tag.
          state.a1 = 3
          state.a2 = 3
          state.b1 = 3
          yield* store.expire([projectTag.all])

          expect(yield* summary.get({ id: "1", org: "a" })).toBe("a/1:v3")
          expect(yield* members.get({ id: "1", org: "a" })).toBe("members:a/1:v3")
          expect(yield* summary.get({ id: "2", org: "a" })).toBe("a/2:v3")
          expect(yield* summary.get({ id: "1", org: "b" })).toBe("b/1:v3")
        }),
      ),
  )

  it.effect(".all invalidates every entry tagged with the parameterized tag, with no need to list .all", () =>
    inMemory(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const projectTag = Query.tag("project", { id: Schema.String })
        const otherTag = Query.tag("projects")
        const state = { calls: 0 }
        const project = Query.define("query-tag/project-only", {
          args: { id: Schema.String },
          success: Schema.String,
          staleTime: "1 hour",
          tags: ({ id }) => [projectTag({ id })],
          fetch: ({ id }) => Effect.sync(() => `${id}:${++state.calls}`),
        })
        expect([yield* project.get({ id: "1" }), yield* project.get({ id: "2" })]).toEqual(["1:1", "2:2"])
        yield* store.expire([otherTag])
        expect([yield* project.get({ id: "1" }), yield* project.get({ id: "2" })]).toEqual(["1:1", "2:2"])
        yield* store.expire([projectTag.all])
        expect([yield* project.get({ id: "1" }), yield* project.get({ id: "2" })]).toEqual(["1:3", "2:4"])
        // A tag's arguments may hold the separator of its levels: still its own entry.
        expect(yield* project.get({ id: "a#b" })).toBe("a#b:5")
        yield* store.expire([projectTag({ id: "a" })])
        expect(yield* project.get({ id: "a#b" })).toBe("a#b:5")
      }),
    ),
  )

  it.effect(".make(badArgs) fails with InvalidQueryArgs", () =>
    Effect.gen(function* () {
      const projectTag = Query.tag("project", { id: Schema.String, org: Schema.String })
      const error = yield* Effect.flip(projectTag.make({ id: 123 as unknown as string, org: "a" }))
      expect(error).toBeInstanceOf(InvalidQueryArgs)
      expect(error._tag).toBe("InvalidQueryArgs")
      expect(error.query).toBe("project")
      expect(() => projectTag({ id: 123 as unknown as string, org: "a" })).toThrow(InvalidQueryArgs)
    }),
  )
})
