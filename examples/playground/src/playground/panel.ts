import { Effect, FiberSet, Layer, Match, Option, Ref, Schema, Stream, SubscriptionRef } from "effect"
import { Loads, Store } from "@adeptus/core/advanced"
import * as CachePort from "@adeptus/core/cache"
import * as Navigation from "@adeptus/core/navigation"
import * as Cache from "@adeptus/core/cache"
import { BrowserNavigation, NavigationMode } from "@adeptus/core/web"
import { atlasId, ProjectId } from "../app/projects/domain"
import { ProjectById } from "../app/projects/queries"
import { project } from "../app/projects/routes"
import { AppRouter } from "../app/router"
import { DemoUser, SignedIn } from "../app/session"
import { HoldAlice, NextScenario, Scenario } from "./api.fake"

// The demo's panel: not part of an app, but what shows the router at work. It chooses
// how the router runs (each choice is kept in localStorage and takes effect on a
// reload), who is signed in, and what the next request to the server does.

/** A choice the panel keeps in localStorage, decoded with its schema: the default
 * when there is none, or one the schema does not know. */
const kept = <A extends string>(key: string, schema: Schema.Codec<A>, otherwise: NoInfer<A>): A =>
  Option.getOrElse(Schema.decodeUnknownOption(schema)(localStorage.getItem(key)), () => otherwise)

const PREFERENCE_KEY = "adeptus:commit"
/** How the browser's history commits, as the panel chose it. */
export const navigationMode: NavigationMode = kept(PREFERENCE_KEY, NavigationMode, "auto")

// What the router's cache keeps: a router keeps nothing unless the app composes a
// cache from `@adeptus/core/cache`, and the panel chooses which.
const STORAGE_KEY = "adeptus:storage"
const Storage = Schema.Literals(["none", "memory", "session", "local"])
type Storage = typeof Storage.Type
/** The cache the panel chose. */
export const storage: Storage = kept(STORAGE_KEY, Storage, "session")
/** That cache, as the Layer the platform is composed with. */
export const cache: Layer.Layer<CachePort.Cache, never, Loads.Loads> = Match.value(storage).pipe(
  Match.when("none", () => CachePort.none),
  Match.when("memory", () => Cache.memory),
  Match.when("session", () => Cache.sessionStorage),
  Match.when("local", () => Cache.localStorage),
  Match.exhaustive,
)

const orbitId = Schema.decodeUnknownSync(ProjectId)("732215c3-80d5-42c1-b515-10842e90b860")
const prismId = Schema.decodeUnknownSync(ProjectId)("62f6c459-e617-40b8-8506-e77225feae2b")

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!

/** The panel beside the page, wired to the router and to the demo's services. It runs
 * for as long as its scope: closed (a hot reload), every listener goes with it. */
export const panel = ({ firstUser }: { readonly firstUser: DemoUser }) =>
  Effect.gen(function* () {
    const router = yield* AppRouter
    const scenario = yield* NextScenario
    const signedIn = yield* SignedIn
    const holdAlice = yield* HoldAlice
    // What the page's buttons start runs in the program's scope.
    const run = yield* FiberSet.makeRuntime<NextScenario | Store.Ports>()

    const controls = yield* Effect.acquireRelease(
      Effect.sync(() => new AbortController()),
      (controller) => Effect.sync(() => controller.abort()),
    )
    const listen = (control: HTMLElement, type: string, handler: () => void) =>
      control.addEventListener(type, handler, { signal: controls.signal })

    // What the next project load does: a Ref the loader reads.
    const resetScenario = () => {
      document.querySelector<HTMLInputElement>('input[name="scenario"][value="success"]')!.checked = true
    }
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scenario"]')) {
      listen(input, "change", () => {
        const next = Schema.decodeUnknownOption(Scenario)(input.value)
        if (Option.isSome(next)) run(Ref.set(scenario, next.value))
      })
    }

    // The session -------------------------------------------------------------
    // Alice or Bob: the router follows the change at once, on the page it is on.
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="user"]')) {
      input.checked = input.value === firstUser
      listen(input, "change", () => {
        const user = Schema.decodeUnknownOption(DemoUser)(input.value)
        if (Option.isNone(user)) return
        document.cookie = `demo-user=${user.value}; path=/; samesite=lax`
        run(SubscriptionRef.set(signedIn, user.value))
      })
    }
    // While checked, Alice's inbox answers only when it is unchecked: her late answer,
    // after Bob signed in, is never shown.
    const hold = document.querySelector<HTMLInputElement>("#hold-alice")!
    listen(hold, "change", () => run(SubscriptionRef.set(holdAlice, hold.checked)))

    // The commit mode -------------------------------------------------------
    const native = Navigation.hasNativePrecommit()
    const { mode } = yield* BrowserNavigation
    $("#mode").textContent = mode
    $("#mode").className = mode === "native" ? "mode-native" : ""
    $("#mode-explained").textContent =
      mode === "native"
        ? "This browser supports NavigationPrecommitController. The precommitHandler waits for data while the browser shows its own loading indicator."
        : native
          ? "Emulation is on. The router calls preventDefault() on the navigate event, loads the data and navigates again with a flag in info."
          : "This browser lacks precommitHandler. The router calls preventDefault() on the navigate event, loads the data and navigates again with a flag in info."
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="commit"]')) {
      input.checked = input.value === navigationMode
      if (input.value === "native" && !native) input.disabled = true
      listen(input, "change", () => {
        localStorage.setItem(PREFERENCE_KEY, input.value)
        location.reload()
      })
    }

    // The cache's storage ------------------------------------------------------
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="storage"]')) {
      input.checked = input.value === storage
      listen(input, "change", () => {
        localStorage.setItem(STORAGE_KEY, input.value)
        location.reload()
      })
    }
    listen($("#clear-storage"), "click", () => {
      for (const area of [sessionStorage, localStorage]) {
        for (const key of Object.keys(area))
          if (key.startsWith("adeptus") && key !== STORAGE_KEY && key !== PREFERENCE_KEY) area.removeItem(key)
      }
      location.reload()
    })

    // Other ways to navigate ------------------------------------------------
    const told = $("#navigate-result")
    listen($("#via-navigation"), "click", () => {
      // Not the router's API: the browser's own, which the router hears like any other.
      const move = window.navigation.navigate(AppRouter.tree.href(project, { id: orbitId }))
      move.committed?.catch(() => undefined)
      move.finished?.catch(() => undefined)
    })
    listen($("#via-location"), "click", () => {
      location.href = AppRouter.tree.href(project, { id: prismId })
    })
    listen($("#via-router"), "click", () => {
      told.textContent = "router.navigate(…) in progress"
      run(
        router.navigate(AppRouter.tree.href(project, { id: atlasId })).pipe(
          Effect.match({
            onSuccess: (result) => `router.navigate → ${result._tag} ${result.href}`,
            onFailure: (error) => `router.navigate → ${error._tag}: ${error.message}`,
          }),
          Effect.tap((text) => Effect.sync(() => (told.textContent = text))),
        ),
      )
    })
    listen($("#via-back"), "click", () => run(router.back))
    listen($("#via-reload"), "click", () => run(router.reload))
    // Every project made old from outside the router, in the store it reads: the one on
    // screen is loaded again behind what is shown.
    listen($("#invalidate-projects"), "click", () => {
      told.textContent = "Called ProjectById.invalidateAll on the app’s Store"
      run(ProjectById.invalidateAll)
    })

    // The status bar ----------------------------------------------------------
    let shown = -1
    let actionsSeen = (yield* router.state).actions
    const status = (state: Effect.Success<typeof router.state>) => {
      const screen = state.screen
      $("#current-path").textContent = location.pathname + location.search + location.hash
      $("#source").textContent = {
        network: "network",
        cache: "cache",
        "stale-cache": "stale cache, revalidating",
        placeholder: "placeholder data, checking",
        stored: `from ${storage === "local" ? "localStorage" : "sessionStorage"}, revalidating`,
        persisted: "from history entry, revalidating",
      }[state.source]
      $("#pending").textContent = state.pending
        ? `loading ${state.pending.href}`
        : screen._tag === "Loading"
          ? "loading (immediate commit)"
          : "ready"
      if (state.linkFailure || screen.screenId !== shown || state.actions !== actionsSeen) resetScenario()
      shown = screen.screenId
      actionsSeen = state.actions
    }
    // The state now, then each change of it, for as long as the panel's scope.
    yield* Stream.runForEach(router.changes, (state) => Effect.sync(() => status(state)))
    return yield* Effect.never
  })
