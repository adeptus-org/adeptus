import { Context, Effect } from "effect"
import type { Scope } from "effect"

/**
 * What a tool outside the router may ask of it: the way in, where the journal
 * (`RouterJournal`) is the way out. Each router made under an inspector hands it its
 * handle, for as long as the router lasts. The default inspector takes none, and a
 * router made without one hands nothing.
 *
 * The handle is the router's own operations, no new ones: a tool asks what the app
 * could, so what it asks shows in the journal as the app's own would.
 */
export interface RouterHandle {
  /** Makes these keys old, as a query's `invalidate` does: what the screen shows of
   * them loads again behind it. */
  readonly invalidate: (keys: ReadonlyArray<string>) => Effect.Effect<void>
  readonly navigate: (href: string) => Effect.Effect<void>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
}

export interface RouterInspector {
  readonly enabled: boolean
  /** Takes a router's handle until the scope closes. */
  readonly attach: (handle: RouterHandle) => Effect.Effect<void, never, Scope.Scope>
}

export const noop: RouterInspector = { enabled: false, attach: () => Effect.void }

export const RouterInspector = Context.Reference<RouterInspector>("effect-router/RouterInspector", {
  defaultValue: () => noop,
})
