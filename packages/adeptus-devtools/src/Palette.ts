import { Effect, ScopedRef, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { Command, Dialog } from "@adeptus/ui"
import type { CommandHandle, DialogHandle } from "@adeptus/ui"

/** The command palette: its dialog, its list and what is typed in it. */
export interface PaletteStore {
  readonly paletteOpen: SubscriptionRef.SubscriptionRef<boolean>
  readonly paletteQuery: SubscriptionRef.SubscriptionRef<string>
  readonly paletteDialog: DialogHandle
  /** A fresh list each time the palette opens. */
  readonly paletteCommands: CommandHandle
}

export const makePalette: Effect.Effect<PaletteStore, never, Scope.Scope> = Effect.gen(function* () {
  const paletteOpen = yield* SubscriptionRef.make(false)
  const paletteQuery = yield* SubscriptionRef.make("")
  const makeCommands = Command.make({
    id: "devtools-make-commands",
    filter: "contains",
    onQueryChange: (query) => Effect.runSync(SubscriptionRef.set(paletteQuery, query)),
  })
  const commands = yield* ScopedRef.fromAcquire(makeCommands)
  const paletteDialog = yield* Dialog.make({
    id: "devtools-palette-dialog",
    onOpenChange: (active) => {
      Effect.runSync(SubscriptionRef.set(paletteOpen, active))
      if (!active) ScopedRef.getUnsafe(commands).instance.api.setQuery("")
    },
    // Release subscriptions for old cache keys and journal sequence numbers.
    onOpenChangeComplete: (active) => {
      if (!active) Effect.runSync(ScopedRef.set(commands, makeCommands))
    },
  })
  return {
    paletteOpen,
    paletteQuery,
    paletteDialog,
    get paletteCommands() {
      return ScopedRef.getUnsafe(commands)
    },
  }
})
