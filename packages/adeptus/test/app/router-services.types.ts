// The router's pieces declare what each offers: operations named for what their
// callers mean, never the maps, refs or fiber sets kept inside their layers.
import type { Effect, Option } from "effect"
import type { ScreenState } from "../../src/core/router/screen/Screens"
import type { Lifetimes } from "../../src/core/router/session/Generations"
import type { Owners } from "../../src/core/router/session/Owners"
import type { FirstRedirect, Redirecting } from "../../src/core/router/navigation/Redirects"
import type { ScreenResources } from "../../src/core/router/resources/Resources"
import type { ResourceStart, Started } from "../../src/core/router/resources/ResourceStart"
import type { ResourceRevalidation } from "../../src/core/router/resources/ResourceRevalidation"
import type { RefreshRead } from "../../src/core/router/resources/Refreshes"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

type Screens = ScreenState["Service"]
// @ts-expect-error the drawers are subscribed to, not handed out
export type Drawers = Screens["drawers"]
// @ts-expect-error the state's ref stays inside its layer
export type StateRef = Screens["ref"]
// @ts-expect-error which navigation took the screen is claimed, not set
export type Shown = Screens["shown"]
export const claims: Same<
  Screens["claimScreen"],
  (navigation: Parameters<Screens["claimScreen"]>[0]) => Effect.Effect<boolean>
> = true

// @ts-expect-error a new session is followed, not written into a cell
export type Generations = Lifetimes["Service"]["generations"]
export const identity: Same<Lifetimes["Service"]["identity"], () => string> = true

type Owner = ReturnType<Owners["Service"]["mountOwner"]>
// @ts-expect-error an owner hands out the turn of an answer, not its counter
export type Revision = Owner["revision"]

export const firstRedirect: Same<Redirecting["Service"]["firstRedirect"], () => Option.Option<FirstRedirect>> = true

// Binding, starting and revalidating a screen's resources are three services.
// @ts-expect-error revalidation is its own service
export type Revalidate = ScreenResources["Service"]["revalidate"]
// @ts-expect-error starting before a commit is its own service
export type Start = ScreenResources["Service"]["startResources"]
export const starts: keyof ResourceStart["Service"] = "startResources"
export const revalidates: keyof ResourceRevalidation["Service"] = "revalidate"
// A form's shared forced reads are there or not: never undefined.
export const afterAction: Same<Started["afterAction"], Option.Option<RefreshRead>> = true

// @ts-expect-error a navigation has no index of completed reads by data key
export type AnswersByKey = Started["loads"]
// @ts-expect-error a refresh cannot replay an outcome for another caller
export type ReplayAnswer = RefreshRead["deliver"]

// Refreshing keeps the caller's three Effect channels intact.
export const refreshJob = <A, E, R>(refresh: RefreshRead, job: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  refresh.read(job)
