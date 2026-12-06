import { Context, Data, Effect } from "effect"
import { expectTypeOf } from "vitest"
import { Route, type ServicesOf } from "../../src/router"
import type { ActionErrorOf } from "../../src/router/core/Route"

class Failure extends Data.TaggedError("Failure")<{}> {}
class Writer extends Context.Service<Writer, { put: () => Effect.Effect<void, Failure> }>()("Writer") {}
const child = Route.define("/form", {
  id: "form", load: () => Effect.succeed(1),
  actions: ({ action }) => ({
    put: action({ run: () => Effect.flatMap(Writer, (writer) => writer.put()) }),
  }),
})
expectTypeOf<ServicesOf<typeof child>>().toEqualTypeOf<Writer>()
expectTypeOf<ActionErrorOf<typeof child>>().toEqualTypeOf<Failure>()
expectTypeOf<keyof typeof child["~types"]["actions"]>().toEqualTypeOf<"put">()
