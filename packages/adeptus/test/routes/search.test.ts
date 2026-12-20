import { Effect, Layer, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { InvalidSearch, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const ListSearch = Schema.Struct({ page: Schema.FiniteFromString, q: Schema.optional(Schema.String) })

it.live("decodes the query with the route's schema, builds it into links, and reloads when it changes the key", () =>
  Effect.gen(function* () {
    const loaded: Array<unknown> = []
    const list = Route.define({
      id: "list",
      search: ListSearch,
      load: ({ search }) => Effect.sync(() => loaded.push(search)).pipe(Effect.as(`page ${search.page}`)),
    })
    // The same thing at every page of its query: the key leaves the query out.
    const board = Route.define({
      id: "board",
      search: Schema.Struct({ tab: Schema.optional(Schema.Literals(["a", "b"])) }),
      load: {
        key: () => "board",
        staleTime: "1 minute",
        run: () => Effect.sync(() => loaded.push("board")).pipe(Effect.as("board")),
      },
    })

    const tree = Route.tree([
      { path: "/list", route: list },
      { path: "/board", route: board },
    ])
    expect(tree.href(list, { search: { page: 2, q: "a b" } })).toBe("/list?page=2&q=a+b")
    expect(tree.href(board)).toBe("/board")
    expect(tree.href(board, { search: { tab: "b" } })).toBe("/board?tab=b")

    const memory = yield* Navigation.makeMemory("https://app.test/list?page=2&other=1")
    const router = yield* Router.make({ routes: tree }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const first = router.snapshot().screen
    expect(first._tag === "Ready" && first.search).toEqual({ page: 2 })
    expect(loaded).toEqual([{ page: 2 }])

    // Only the query changes, and with it the key: it navigates and loads.
    yield* router.navigate(tree.href(list, { search: { page: 3, q: "x" } }))
    const second = router.snapshot().screen
    expect(second._tag === "Ready" && second.data).toBe("page 3")
    expect(second._tag === "Ready" && second.search).toEqual({ page: 3, q: "x" })
    expect(memory.entries()).toEqual(["/list?page=2&other=1", "/list?page=3&q=x"])

    // A query the schema refuses: the route's error, typed, on screen.
    yield* router.navigate("/list?page=many")
    const refused = router.snapshot().screen
    expect(refused._tag).toBe("Invalid")
    expect(refused._tag === "Invalid" && refused.error).toBeInstanceOf(InvalidSearch)
    expect(refused._tag === "Invalid" && refused.error.fields).toEqual(["page"])
    expect(loaded).toHaveLength(2)

    // The query changes, the key does not: it navigates, and the data is the one held.
    yield* router.navigate(tree.href(board))
    yield* router.navigate(tree.href(board, { search: { tab: "a" } }))
    const tab = router.snapshot().screen
    expect(tab._tag === "Ready" && tab.search).toEqual({ tab: "a" })
    expect(loaded.filter((entry) => entry === "board")).toHaveLength(1)
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless))),
)

it.effect("round trips undefined search values without filling optional keys or bypassing defaults", () =>
  Effect.gen(function* () {
    const list = Route.define({
      id: "issues",
      search: Schema.Struct({
        status: Schema.UndefinedOr(Schema.Literals(["open", "closed"])),
        q: Schema.UndefinedOr(Schema.String),
        sort: Schema.optional(Schema.String),
        owner: Schema.optionalKey(Schema.String),
        lang: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("en"))),
      }),
    })
    const tree = Route.tree([{ path: "/", route: list }])
    const match = (path: string) => tree.match(new URL(path, "https://app.test"))
    for (const [path, status, q] of [
      ["/", undefined, undefined],
      ["/?status=open", "open", undefined],
      ["/?q=hydration", undefined, "hydration"],
      ["/?q=&q=2", undefined, ""],
    ] as const) {
      const found = yield* match(path)
      if (found._tag !== "Matched") throw new Error("Expected a match at " + path)
      expect(found.search).toStrictEqual({ status, q, lang: "en" })
      const again = yield* match(tree.href(list, { search: found.search }))
      expect(again._tag === "Matched" && again.search).toStrictEqual(found.search)
    }
    expect(yield* match("/?status=bogus")).toMatchObject({ _tag: "Invalid", error: { fields: ["status"] } })
  }),
)

it.effect("lets the codec interpret an omitted required value, even for nested unions", () =>
  Effect.gen(function* () {
    const filter = Schema.Union([Schema.Literal("closed"), Schema.UndefinedOr(Schema.Literal("open"))])
    const list = Route.define({
      id: "issues",
      search: Schema.Struct({
        status: filter,
        q: Schema.String,
        lang: Schema.UndefinedOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed("en"))),
      }),
    })
    const tree = Route.tree([{ path: "/", route: list }])
    const match = (path: string) => tree.match(new URL(path, "https://app.test"))
    const found = yield* match("/?q=&q=second")
    expect(found._tag === "Matched" && found.search).toStrictEqual({ status: undefined, q: "", lang: "en" })
    expect(yield* match("/?status=open")).toMatchObject({ _tag: "Invalid", error: { fields: ["q"] } })
  }),
)
