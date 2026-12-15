import { Effect, Option, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Route, type MountedRoute } from "../../src"

const page = Route.define({
  id: "article",
  params: Schema.Struct({ slug: Schema.String }),
  search: Schema.Struct({ page: Schema.optional(Schema.FiniteFromString) }),
  load: ({ params }) => Effect.succeed(params.slug.toUpperCase()),
  resources: ({ data }) => {
    expectTypeOf(data).toEqualTypeOf<string>()
    return {}
  },
})
const shell = Route.define({ id: "shell", load: () => Effect.void })
const tree = Route.tree([{ path: "/library", layout: shell, children: [{ path: ":slug", route: page }] }])

it("looks up a placement by descriptor identity and retains its declared types", () => {
  const { mountedOf } = tree
  const mount = Option.getOrThrow(mountedOf(page))
  expectTypeOf(mount).toEqualTypeOf<MountedRoute<typeof page>>()
  expectTypeOf(mount.descriptor).toEqualTypeOf<typeof page>()
  expectTypeOf(mount.id).toEqualTypeOf<"article">()
  expectTypeOf(mount.params).toEqualTypeOf<typeof page.params>()
  expectTypeOf(mount.search).toEqualTypeOf<typeof page.search>()
  expect(mount.descriptor).toBe(page)
  expect(mount.path).toBe("/library/:slug")
  expect(mount.role).toBe("Page")
  expect(mount.params).toBe(page.params)
  expect(mount.search).toBe(page.search)
  const data = Effect.runSync(
    mount.descriptor.load({
      params: { slug: "atlas" },
      search: { page: 1 },
      url: new URL("https://app.test/library/atlas?page=1"),
      signal: new AbortController().signal,
    }),
  )
  expectTypeOf(data).toEqualTypeOf<string>()
  expect(data).toBe("ATLAS")

  const other = Route.define({ id: "article", load: () => Effect.succeed(42) })
  expect(mountedOf(other)).toEqual(Option.none())
  const elsewhere = Route.tree([{ path: "/archive/:slug", route: page }])
  expect(Option.getOrThrow(elsewhere.mountedOf(page)).path).toBe("/archive/:slug")
})

it("narrows a lookup of either descriptor by its route id", () => {
  for (const route of [shell, page]) {
    const mount = Option.getOrThrow(tree.mountedOf(route))
    if (mount.id === "article") {
      expectTypeOf(mount.descriptor).toEqualTypeOf<typeof page>()
      expectTypeOf(mount.params).toEqualTypeOf<typeof page.params>()
      expect(mount.role).toBe("Page")
    } else {
      expectTypeOf(mount.descriptor).toEqualTypeOf<typeof shell>()
      expectTypeOf(mount.params).toEqualTypeOf<undefined>()
      expect(mount.role).toBe("Layout")
    }
  }
})

it("exposes the same frozen placement by lookup and traversal, without executable callbacks", () => {
  const root = Option.getOrThrow(tree.mountedOf(shell))
  const child = Option.getOrThrow(tree.mountedOf(page))
  expect(tree.mounted[0]).toBe(root)
  expect(root.children[0]).toBe(child)
  expect(Object.isFrozen(root.children)).toBe(true)
  for (const mount of [tree.mounted[0], root.children[0], child]) {
    expect(Object.isFrozen(mount)).toBe(true)
    expect(mount).not.toHaveProperty("resourcesOf")
    expect(mount).not.toHaveProperty("actionsOf")
    expect(mount).not.toHaveProperty("tagsOf")
  }
  // @ts-expect-error A lookup cannot feed arbitrary data to the route's resources.
  void (() => child.resourcesOf({ data: 42, params: { slug: "a" }, search: {} }))
  // @ts-expect-error Traversing roots or children also exposes only placement metadata.
  void (() => tree.mounted[0].children[0].resourcesOf({ data: 42, params: {}, search: {} }))
})
