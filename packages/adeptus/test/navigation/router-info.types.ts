// The router's info and a navigation request have every field there once decoded: a
// history that builds one says whether it is the first screen and what started it.
import { Effect, Option } from "effect"
import type { NavigationHandler, NavigationRequest } from "../../src/core/Navigation"
import { RouterInfo } from "../../src/core/Navigation"

const info = RouterInfo.make({})
export const token: Option.Option<string> = info.token
export const key: Option.Option<string> = info.key
export const redirects: number = info.redirects
export const flags: ReadonlyArray<boolean> = [info.afterAction, info.unblocked]

export const request: NavigationRequest = {
  url: new URL("https://app.test/"),
  kind: "push",
  deferred: true,
  formData: Option.none(),
  info,
  key: Option.none(),
  source: null,
  entryState: undefined,
  initial: false,
}

// @ts-expect-error Whether it is the first screen is said, never left out.
export const unsaid: NavigationRequest = {
  url: new URL("https://app.test/"),
  kind: "push",
  deferred: true,
  formData: Option.none(),
  info,
  key: Option.none(),
  source: null,
  entryState: undefined,
}

// @ts-expect-error An info is made with its fields there, not written as a bare object.
export const bare: RouterInfo = { token: "t" }

// @ts-expect-error A handler says whether it runs a form's action.
export const silent: NavigationHandler = { claims: () => true, decide: () => Effect.never, dropped: () => {} }
