import type { Effect } from "effect"
import { expectTypeOf } from "vitest"
import { Replay } from "../../src"
import type { NavigationKind } from "../../src/navigation"

declare const recording: Replay.Recording
expectTypeOf<Extract<Replay.Input, { _tag: "Invalidate" }>["keys"]>().toEqualTypeOf<ReadonlyArray<string>>()
const restore = Replay.initial(recording, "test")
expectTypeOf<Effect.Error<typeof restore>>().toEqualTypeOf<Replay.IncompleteRecording>()
expectTypeOf<Effect.Services<typeof restore>>().toEqualTypeOf<never>()
expectTypeOf<Effect.Success<typeof restore>["activation"]>().toEqualTypeOf<NavigationKind>()
