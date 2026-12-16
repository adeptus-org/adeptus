import { Clock, Effect, Option, Random } from "effect"

/** Local panel and tab identifiers. The suffix distinguishes peers opened
 * within the same millisecond. */
export const instanceId = Effect.fnUntraced(function* (kind: "tab" | "popout") {
  const at = yield* Clock.currentTimeMillis
  const suffix = yield* Random.nextIntBetween(0, 36 ** 4 - 1)
  return `${kind}-${at}-${suffix.toString(36).padStart(4, "0")}`
})

const storageKey = "adeptus:devtools:tabId"

/** A browser can refuse access to sessionStorage or just refuse the write.
 * Keep one identity for this tab even if it cannot survive a reload. */
export const tabIdFor = Effect.fnUntraced(function* (storage: () => Pick<Storage, "getItem" | "setItem"> | undefined) {
  const saved = yield* Effect.option(Effect.try(() => storage()?.getItem(storageKey)))
  if (Option.isSome(saved) && saved.value) return saved.value
  const created = yield* instanceId("tab")
  yield* Effect.ignore(Effect.try(() => storage()?.setItem(storageKey, created)))
  return created
})
