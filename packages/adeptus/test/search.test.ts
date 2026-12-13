import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { InvalidSearch, Route, Router } from "../src"
import { Navigation } from "../src/advanced"
import { layerMemory } from "./support/defaults"
import { headless } from "./support/headless"

const ListSearch = Schema.Struct({ page: Schema.FiniteFromString, q: Schema.optional(Schema.String) })

it("decodes the query with the route's schema, builds it into links, and reloads when it changes the key", () =>
  Effect.runPromise(Effect.gen(function*() {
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
      key: () => "board",
      load: () => Effect.sync(() => loaded.push("board")).pipe(Effect.as("board")),
      staleTime: "1 minute",
    })

    const tree = Route.tree([{ path: "/list", route: list }, { path: "/board", route: board }])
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
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)))))
