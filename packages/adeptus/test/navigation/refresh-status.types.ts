import { SubscriptionRef } from "effect"
import { expectTypeOf } from "vitest"
import type { LoadError } from "../../src"
import type { RefreshStatus, RouterStatusShape } from "../../src/web"

declare const status: RouterStatusShape
const refresh = SubscriptionRef.getUnsafe(status.refresh)
expectTypeOf(refresh).toEqualTypeOf<RefreshStatus>()
// @ts-expect-error Only a failed refresh has failures.
refresh.failures
if (refresh._tag === "Failed") {
  // There is always a first one.
  expectTypeOf(refresh.failures[0].error).toEqualTypeOf<LoadError<unknown>>()
  expectTypeOf(refresh.failures[0].key).toExtend<string>()
}
