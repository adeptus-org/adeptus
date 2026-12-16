import { Context, Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { Query } from "../../src"
import { DataKey } from "../../src/core/Ids"
import { queryPlan } from "../../src/core/query/Load"
import type { LoadPlan } from "../../src/core/loads/Plan"
import type { CacheStorageError, CacheStorageShape } from "../../src/core/cache/CacheStorage"

class PriceService extends Context.Service<PriceService, Effect.Effect<number, "missing">>()("cache/price") {}
const price = Query.define("test/price", {
  success: Schema.NumberFromString,
  error: Schema.Literal("missing"),
  fetch: () => Effect.flatten(PriceService),
})
const plan = queryPlan(
  DataKey.make("price"),
  price.definition,
  () => [],
  () => Effect.flatten(PriceService),
  () => false,
)
type Load = ReturnType<typeof plan.load>
expectTypeOf<Effect.Success<Load>>().toEqualTypeOf<number>()
expectTypeOf<Effect.Error<Load>>().toEqualTypeOf<"missing">()
expectTypeOf<Effect.Services<Load>>().toEqualTypeOf<PriceService>()
expectTypeOf<Effect.Error<ReturnType<CacheStorageShape["get"]>>>().toEqualTypeOf<CacheStorageError>()
// The storage representation isn't the decoded value.
const encoded = { ...plan, load: () => Effect.succeed("42") }
expectTypeOf(encoded).not.toExtend<LoadPlan<number, "missing", PriceService>>()
