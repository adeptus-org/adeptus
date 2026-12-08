import { Effect, Option } from "effect"
import { ViewRenderer } from "./ViewRenderer"
import { templateRenderer } from "./template/adapter"

export { templateRenderer as defaultRenderer }

/** Both router entry points use templates when the app supplies no renderer. */
export const selectedRenderer = Effect.map(Effect.serviceOption(ViewRenderer), Option.getOrElse(() => templateRenderer))
