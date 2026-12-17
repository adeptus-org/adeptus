import { Context, Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { Query } from "../../src"
import { DataKey } from "../../src/core/Ids"
import { queryPlan } from "../../src/core/query/Load"
import type { LoadPlan } from "../../src/core/loads/Plan"
import type { Evidence } from "../../src/core/store/Evidence"
import type { Scope } from "effect"
import type { CacheHydration, Reservation, Shipment, CacheSession, Landing } from "../../src/core/cache/CachePort"
import type { LentLoad } from "../../src/core/cache/CacheContract"
import type { CacheStorageError, CacheStorageShape } from "../../src/core/cache/CacheStorage"

expectTypeOf<ReturnType<CacheHydration["reserve"]>>().toEqualTypeOf<
  Effect.Effect<Reservation, CacheStorageError, Scope.Scope>
>()

expectTypeOf<"ifVersion" extends keyof Shipment ? true : false>().toEqualTypeOf<false>()
expectTypeOf<Landing["recovered"]>().toEqualTypeOf<ReadonlyArray<string> | undefined>()
expectTypeOf<Evidence["delivery"]>().toEqualTypeOf<"direct" | "retained">()
// Publication must check local validity without a suspension.
expectTypeOf<NonNullable<CacheSession["isCurrent"]>>().toEqualTypeOf<(key: string, version: string) => boolean>()

// A shared load exposes identity, never a list of consumers or mounted views.
expectTypeOf<LentLoad["execution"]>().toEqualTypeOf<symbol>()
expectTypeOf<keyof LentLoad>().toEqualTypeOf<"execution" | "fiber" | "abandon">()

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
)
// The reader requests a policy from the Store. Only the winning attempt sets the HTTP mode.
expectTypeOf<Parameters<typeof plan.load>>().toEqualTypeOf<[AbortSignal]>()
type Load = ReturnType<typeof plan.load>
expectTypeOf<Effect.Success<Load>>().toEqualTypeOf<number>()
expectTypeOf<Effect.Error<Load>>().toEqualTypeOf<"missing">()
expectTypeOf<Effect.Services<Load>>().toEqualTypeOf<PriceService>()
expectTypeOf<Effect.Error<ReturnType<CacheStorageShape["get"]>>>().toEqualTypeOf<CacheStorageError>()
// The storage representation isn't the decoded value.
const encoded = { ...plan, load: () => Effect.succeed("42") }
expectTypeOf(encoded).not.toExtend<LoadPlan<number, "missing", PriceService>>()
