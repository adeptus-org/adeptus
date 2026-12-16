import { Boolean as Bool, Context, Effect, Layer, Schema } from "effect"
import { Route } from "../../src"
import type { ErrorOf, GivenAt, ReadServicesOfTree, RoutesOfTree, ServicesOf, ServicesOfTree } from "../../src"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
class Denied extends Schema.TaggedError<Denied>()("Denied", {}) {}
class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}
class Tenant extends Context.Service<Tenant, string>()("types/Tenant") {}
class Access extends Context.Service<
  Access,
  {
    allow(tenant: string, id: number, tab: "edit" | "read"): Effect.Effect<void, Denied>
  }
>()("types/Access") {}
class Editor extends Context.Service<Editor, number>()("types/Editor") {}
class Files extends Context.Service<
  Files,
  {
    open(tenant: string, id: number): Effect.Effect<number, Offline>
  }
>()("types/Files") {}

const tenant = Route.define({
  id: "tenant",
  params: Schema.Struct({ org: Schema.String }),
  provides: ({ params }) => Layer.succeed(Tenant, params.org),
})
const project = Route.define({
  id: "project",
  params: Schema.Struct({ org: Schema.String, id: Schema.NumberFromString }),
  search: Schema.Struct({ tab: Schema.Literals(["edit", "read"]) }),
  guard: ({ params, search, url }) =>
    Effect.gen(function* () {
      yield* Effect.when(Route.redirect("/"), Effect.succeed(url.pathname === "/old"))
      const access = yield* Access
      yield* access.allow(yield* Tenant, params.id, search.tab)
      // @ts-expect-error a numeric path field has already been decoded
      params.id.toUpperCase()
    }),
  provides: ({ params }) =>
    Layer.effect(
      Editor,
      Effect.gen(function* () {
        const files = yield* Files
        return yield* files.open(yield* Tenant, params.id)
      }),
    ),
  load: { key: ({ params }) => String(params.id), run: () => Effect.map(Editor, (value) => value + 1) },
})
const tree = Route.tree([{ path: "/:org", layout: tenant, children: [{ path: ":id", route: project }] }])
export const projectError: Same<ErrorOf<typeof project>, Denied | Offline> = true
export const projectNeeds: Same<ServicesOf<typeof project>, Tenant | Access | Files> = true
export const treeNeeds: Same<ServicesOfTree<typeof tree>, Access | Files> = true
export const serverNeeds: Same<ReadServicesOfTree<typeof tree>, Access | Files> = true
export const projectGives: Same<GivenAt<RoutesOfTree<typeof tree>, "project">, Tenant | Editor> = true

// Authorization runs before this level's Layer, so it cannot discharge its own input.
const sameLevel = Route.define({
  id: "same-level",
  guard: () => Effect.asVoid(Editor),
  provides: Layer.succeed(Editor, 1),
})
export const authNeedsEditor: Same<ServicesOf<typeof sameLevel>, Editor> = true
export const index = Route.tree([{ path: "/", layout: Route.define({ id: "root" }), index: sameLevel }])
export const indexGives: Same<GivenAt<RoutesOfTree<typeof index>, "same-level">, Editor> = true

// @ts-expect-error a guard admits or refuses and cannot publish a Context
Route.define({ id: "bad-guard", guard: () => Effect.succeed(Context.make(Tenant, "a")) })
// @ts-expect-error Layers receive only params, never transient search fields
Route.define({ id: "bad-input", provides: ({ search }) => Layer.succeed(Tenant, search.org) })
// @ts-expect-error a plain array is not a Layer
Route.define({ id: "bad-array", provides: [Layer.succeed(Tenant, "a")] })

// A conditional Layer provides only the services that exist in every possible outcome.
declare const active: boolean
const primary = Layer.succeed(Editor, 1)
const backup = Layer.succeed(Tenant, "a")
const conditional = Route.define({
  id: "conditional",
  provides: () => Bool.match(active, { onTrue: () => primary, onFalse: () => backup }),
  load: () => Effect.all([Editor, Tenant]),
})
export const conditionalNeeds: Same<ServicesOf<typeof conditional>, Editor | Tenant> = true
// @ts-expect-error A conditional spread could omit a service the page reads.
Route.define({ id: "optional", ...(active && { provides: primary }), load: () => Effect.asVoid(Editor) })
// @ts-expect-error A data-less route cannot promise its descendants an optional Layer either.
Route.define({ id: "optional-index", ...(active && { provides: primary }) })

// Schemas used to infer the address must be present for every declaration.
const fields = Schema.Struct({ key: Schema.String })
// @ts-expect-error An optional params schema could give the guard an undecoded address.
Route.define({
  id: "bad-params",
  ...(active && { params: fields }),
  guard: ({ params }) => Effect.asVoid(Effect.succeed(params.key)),
})
// @ts-expect-error Search fields also depend on their schema being present.
Route.define({
  id: "bad-search",
  ...(active && { search: fields }),
  guard: ({ search }) => Effect.asVoid(Effect.succeed(search.key)),
})

// A redirect's status is one a server may answer a redirect with.
Route.define({ id: "moved", guard: () => Route.redirectWith(308)("/moved") })
// @ts-expect-error 200 is not a redirect.
Route.redirectWith(200)
