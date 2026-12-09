import { Context, MutableRef, Option } from "effect"

/**
 * Where the reads of a scope say they saw a response nobody may keep (`no-store`):
 * a server's request provides one, and reads it before it writes its headers. It is
 * set even by a fetch that later fails, and stays set. None where nobody asks.
 */
export const NoStoreSeen = Context.Reference<Option.Option<MutableRef.MutableRef<boolean>>>("effect-router/NoStoreSeen", {
  defaultValue: () => Option.none(),
})

/** Marks it, where it is provided. Synchronous: a fetch's `respond` is. */
export const markNoStore = (seen: Option.Option<MutableRef.MutableRef<boolean>>) => {
  for (const flag of Option.toArray(seen)) MutableRef.set(flag, true)
}
