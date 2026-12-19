import { expectTypeOf } from "vitest"
import { Field, type OptionalPartFn } from "../src/index"

// An error can be an empty fragment even when the control is always present.
expectTypeOf<typeof Field.Error>().toEqualTypeOf<OptionalPartFn<typeof Field.primitive, "div", "error">>()
