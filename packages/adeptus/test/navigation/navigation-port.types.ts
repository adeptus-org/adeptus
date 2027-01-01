// The history the router moves through answers with Effects, and `navigate` is told
// everything it needs: where the entry goes, its state and what to run on an abort.
import { Effect, Option } from "effect"
import type { Scope } from "effect"
import * as Navigation from "../../src/navigation"

declare const history: Navigation.NavigationShape
const info = Navigation.RouterInfo.make({})

export const reads: Effect.Effect<readonly [URL, Navigation.EntryId, unknown, Navigation.NavigationKind]> = Effect.all([
  history.currentUrl,
  history.currentEntryId,
  history.currentState,
  history.activation,
])
export const around: Effect.Effect<Option.Option<URL>> = history.urlAt(-1)
export const kept: Effect.Effect<boolean> = history.setState({})
export const moves: ReadonlyArray<Effect.Effect<void>> = [history.traverse(-1), history.reload(info)]
export const asked: Effect.Effect<boolean> = history.blocks(Navigation.NavigationAttempt.cases.Unload.make({}))

export const started: Effect.Effect<Navigation.Started> = history.navigate("/a", {
  history: "push",
  info,
  state: Option.some({ scroll: 0 }),
  onAbort: Effect.void,
})
export const plain: Effect.Effect<Navigation.Started> = history.navigate("/a", Navigation.navigateOptions("auto", info))
/** What started it is told only where it is known. */
export const pressed: Effect.Effect<Navigation.Started> = history.navigate(
  "/a",
  Navigation.navigateOptions("auto", info, { source: document.body }),
)

// @ts-expect-error Where the entry goes is said, never left to a default.
export const unsaid = history.navigate("/a", { info, state: Option.none(), onAbort: Effect.void })

// @ts-expect-error What runs on an abort is an Effect, not a callback.
export const callback = history.navigate("/a", { history: "push", info, state: Option.none(), onAbort: () => {} })

// @ts-expect-error The address is read through an Effect.
export const synchronous: URL = history.currentUrl

export const handler: Navigation.NavigationHandler = {
  claims: () => true,
  decide: () => Effect.succeed({ _tag: "Cancel" }),
  dropped: () => Effect.void,
  acts: () => Effect.succeed(false),
}

// @ts-expect-error Running a form's action is told as an Effect.
export const told: Navigation.NavigationHandler = { ...handler, acts: () => false }

export const listening: Effect.Effect<void, never, Scope.Scope> = history.listen(handler)
