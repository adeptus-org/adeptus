import { Context, Effect, Layer, Match, Option, Predicate, Ref, Schema, Stream, SubscriptionRef } from "effect"
import { Loads, Store } from "@adeptus/core/advanced"
import * as CachePort from "@adeptus/core/cache"
import * as Navigation from "@adeptus/core/navigation"
import * as Cache from "@adeptus/core/cache"
import type { Child } from "@adeptus/core/renderer/template"
import { BrowserNavigation, NavigationMode, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { RadioGroup } from "@adeptus/ui/radio"
import { Switch } from "@adeptus/ui/switch"
import { atlasId, ProjectId } from "../app/projects/domain"
import { ProjectById } from "../app/projects/queries"
import { project } from "../app/projects/routes"
import { AppRouter } from "../app/router"
import { DemoUser, SignedIn } from "../app/session"
import { mountIn } from "../app/ui/standalone"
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

/** What the status bar says of the router. */
interface RouterLine {
  readonly path: string
  readonly source: string
  readonly pending: string
}

/** The panel's state and what its controls do: each Effect has what it needs. */
interface PanelShape {
  /** How this history commits, and whether this browser could do it natively. */
  readonly mode: string
  readonly native: boolean
  readonly line: SubscriptionRef.SubscriptionRef<RouterLine>
  /** The next request's scenario as the panel shows it: back to success on each new screen. */
  readonly scenario: SubscriptionRef.SubscriptionRef<Scenario>
  readonly user: SubscriptionRef.SubscriptionRef<DemoUser>
  readonly hold: SubscriptionRef.SubscriptionRef<boolean>
  /** What the last of the other ways to navigate said. */
  readonly told: SubscriptionRef.SubscriptionRef<string>
  readonly chooseScenario: (value: string | null) => Effect.Effect<void>
  readonly signIn: (value: string | null) => Effect.Effect<void>
  readonly holdAlice: (held: boolean) => Effect.Effect<void>
  readonly chooseCommit: (value: string | null) => Effect.Effect<void>
  readonly chooseStorage: (value: string | null) => Effect.Effect<void>
  readonly clearStorage: Effect.Effect<void>
  readonly viaNavigation: Effect.Effect<void>
  readonly viaLocation: Effect.Effect<void>
  readonly viaRouter: Effect.Effect<void>
  readonly back: Effect.Effect<void>
  readonly reload: Effect.Effect<void>
  readonly invalidateProjects: Effect.Effect<void>
}
class Panel extends Context.Service<Panel, PanelShape>()("demo/Panel") {}

/** A choice of the panel's controls, decoded: nothing when the schema does not know it. */
const decided =
  <A>(schema: Schema.Codec<A>, then: (value: A) => Effect.Effect<void>) =>
  (value: string | null): Effect.Effect<void> =>
    Option.match(Schema.decodeUnknownOption(schema)(value), { onNone: () => Effect.void, onSome: then })

/** A choice kept for the next start: it takes effect on a reload. */
const keptForReload = (key: string) => (value: string) =>
  Effect.sync(() => {
    localStorage.setItem(key, value)
    location.reload()
  })

// The view ----------------------------------------------------------------------

type UI = Page.TemplateUI
type RadioGroupOf = Parameters<typeof RadioGroup.Root>[1]

/** One radio of a group, in its label. */
const choice = (ui: UI, group: RadioGroupOf, value: string, label: ReadonlyArray<Child>, disabled = false) =>
  ui.el(
    "label",
    { class: "choice" },
    RadioGroup.Root(
      ui,
      group,
      { slotProps: { value, disabled }, attrs: { class: "radio", "data-value": value } },
      RadioGroup.Indicator(ui, group, { slotProps: { value }, attrs: { class: "radio-dot" } }),
    ),
    ui.el("span", {}, ...label),
  )

const RouterState = Page.component(
  { uses: { panel: Panel }, follows: ({ panel }) => ({ line: panel.line }) },
  (_: {}, { panel }, ui, { line }) =>
    ui.el(
      "section",
      { class: "side-block" },
      ui.el("h2", { class: "side-title" }, "Router state"),
      ui.el(
        "dl",
        { class: "status" },
        ui.el("div", {}, ui.el("dt", {}, "URL"), ui.el("dd", { id: "current-path" }, line.path)),
        ui.el(
          "div",
          {},
          ui.el("dt", {}, "Commit"),
          ui.el("dd", { id: "mode", class: panel.mode === "native" ? "mode-native" : "" }, panel.mode),
        ),
        ui.el("div", {}, ui.el("dt", {}, "Data"), ui.el("dd", { id: "source" }, line.source)),
        ui.el("div", {}, ui.el("dt", {}, "Status"), ui.el("dd", { id: "pending" }, line.pending)),
      ),
    ),
)

const Session = Page.component(
  {
    uses: { panel: Panel },
    state: () => ({
      group: RadioGroup.local({ id: "panel-user", name: "user" }),
      hold: Switch.local({ id: "panel-hold-alice", checked: false }),
    }),
    follows: ({ panel }) => ({ user: panel.user, held: panel.hold }),
  },
  (_: {}, { panel }, ui, { user, held }) => {
    const { group, hold } = ui.state.value
    return ui.el(
      "fieldset",
      { class: "side-block", id: "session-panel" },
      ui.el("legend", { class: "side-title", id: "session-title" }, "Session"),
      group.render({ value: user, onValueChange: panel.signIn }, () =>
        RadioGroup.Group(
          ui,
          group,
          { attrs: { class: "side-choices", "aria-labelledby": "session-title" } },
          choice(ui, group, "alice", ["Alice"]),
          choice(ui, group, "bob", ["Bob"]),
        ),
      ),
      ui.el(
        "label",
        { class: "choice" },
        hold.render({ checked: held, onCheckedChange: panel.holdAlice }, () =>
          Switch.Root(
            ui,
            hold,
            { attrs: { class: "switch", id: "hold-alice" } },
            Switch.Thumb(ui, hold, { attrs: { class: "switch-thumb" } }),
          ),
        ),
        "Hold Alice’s inbox response",
      ),
      ui.el(
        "p",
        { class: "side-note" },
        "Switch users to clear the previous session’s data. The router ignores any responses that arrive after the switch.",
      ),
    )
  },
)

const explained = (mode: string, native: boolean) =>
  Match.value({ mode, native }).pipe(
    Match.when(
      { mode: "native" },
      () =>
        "This browser supports NavigationPrecommitController. The precommitHandler waits for data while the browser shows its own loading indicator.",
    ),
    Match.when(
      { native: true },
      () =>
        "Emulation is on. The router calls preventDefault() on the navigate event, loads the data and navigates again with a flag in info.",
    ),
    Match.orElse(
      () =>
        "This browser lacks precommitHandler. The router calls preventDefault() on the navigate event, loads the data and navigates again with a flag in info.",
    ),
  )

const CommitMode = Page.component(
  { uses: { panel: Panel }, state: () => ({ group: RadioGroup.local({ id: "panel-commit", name: "commit" }) }) },
  (_: {}, { panel }, ui) => {
    const { group } = ui.state.value
    return ui.el(
      "fieldset",
      { class: "side-block", id: "commit-panel" },
      ui.el("legend", { class: "side-title", id: "commit-title" }, "Commit mode"),
      group.render({ value: navigationMode, onValueChange: panel.chooseCommit }, () =>
        RadioGroup.Group(
          ui,
          group,
          { attrs: { class: "side-choices", "aria-labelledby": "commit-title" } },
          choice(ui, group, "auto", ["Automatic"]),
          choice(ui, group, "native", ["Native (", ui.el("code", {}, "precommitHandler"), ")"], !panel.native),
          choice(ui, group, "emulated", ["Emulated"]),
        ),
      ),
      ui.el("p", { class: "side-note", id: "mode-explained" }, explained(panel.mode, panel.native)),
    )
  },
)

const CacheStorage = Page.component(
  {
    uses: { panel: Panel },
    state: () => ({
      group: RadioGroup.local({ id: "panel-storage", name: "storage" }),
      clear: Button.local({ id: "panel-clear-storage" }),
    }),
  },
  (_: {}, { panel }, ui) => {
    const { group, clear } = ui.state.value
    return ui.el(
      "fieldset",
      { class: "side-block", id: "storage-panel" },
      ui.el("legend", { class: "side-title", id: "storage-title" }, "Cache storage"),
      group.render({ value: storage, onValueChange: panel.chooseStorage }, () =>
        RadioGroup.Group(
          ui,
          group,
          { attrs: { class: "side-choices", "aria-labelledby": "storage-title" } },
          choice(ui, group, "none", ["No cache (router default)"]),
          choice(ui, group, "memory", ["Memory only"]),
          choice(ui, group, "session", ["sessionStorage (this tab)"]),
          choice(ui, group, "local", ["localStorage (all tabs)"]),
        ),
      ),
      ui.el(
        "p",
        { class: "side-note" },
        "Pass a layer from ",
        ui.el("code", {}, "@adeptus/core/cache"),
        " to ",
        ui.el("code", {}, "WebRouter.platform({ cache })"),
        ". Choose ",
        ui.el("code", {}, "Cache.memory"),
        ", ",
        ui.el("code", {}, "Cache.sessionStorage"),
        " or ",
        ui.el("code", {}, "Cache.localStorage"),
        ".",
      ),
      ui.el(
        "div",
        { class: "side-buttons" },
        clear.render({}, () =>
          Button.Root(
            ui,
            clear,
            { attrs: { id: "clear-storage", on: { click: () => panel.clearStorage } } },
            "Clear storage and reload",
          ),
        ),
      ),
    )
  },
)

const NextRequest = Page.component(
  {
    uses: { panel: Panel },
    state: () => ({ group: RadioGroup.local({ id: "panel-scenario", name: "scenario" }) }),
    follows: ({ panel }) => ({ scenario: panel.scenario }),
  },
  (_: {}, { panel }, ui, { scenario }) => {
    const { group } = ui.state.value
    return ui.el(
      "fieldset",
      { class: "side-block", id: "scenario-panel" },
      ui.el("legend", { class: "side-title", id: "scenario-title" }, "Next server request"),
      group.render({ value: scenario, onValueChange: panel.chooseScenario }, () =>
        RadioGroup.Group(
          ui,
          group,
          { attrs: { class: "side-choices", "aria-labelledby": "scenario-title" } },
          choice(ui, group, "success", ["Succeed"]),
          choice(ui, group, "origin", ["Show an error on the link"]),
          choice(ui, group, "destination", ["Show an error on the destination page"]),
          choice(ui, group, "action", ["Fail the next action"]),
        ),
      ),
    )
  },
)

/** The other ways to navigate: one button each, by its id and label. */
const ways = [
  { id: "via-navigation", label: "navigation.navigate(Orbit)", run: (panel: PanelShape) => panel.viaNavigation },
  { id: "via-location", label: "location.href = Prism", run: (panel: PanelShape) => panel.viaLocation },
  { id: "via-router", label: "router.navigate(Atlas)", run: (panel: PanelShape) => panel.viaRouter },
  { id: "via-back", label: "Back", run: (panel: PanelShape) => panel.back },
  { id: "via-reload", label: "Reload data", run: (panel: PanelShape) => panel.reload },
  {
    id: "invalidate-projects",
    label: "ProjectById.invalidateAll",
    run: (panel: PanelShape) => panel.invalidateProjects,
  },
] as const

const wayButtons = () => ({
  "via-navigation": Button.local({ id: "panel-via-navigation" }),
  "via-location": Button.local({ id: "panel-via-location" }),
  "via-router": Button.local({ id: "panel-via-router" }),
  "via-back": Button.local({ id: "panel-via-back" }),
  "via-reload": Button.local({ id: "panel-via-reload" }),
  "invalidate-projects": Button.local({ id: "panel-invalidate-projects" }),
})

const OtherWays = Page.component(
  { uses: { panel: Panel }, state: wayButtons, follows: ({ panel }) => ({ told: panel.told }) },
  (_: {}, { panel }, ui, { told }) =>
    ui.el(
      "fieldset",
      { class: "side-block" },
      ui.el("legend", { class: "side-title" }, "Other ways to navigate"),
      ui.el("p", { class: "side-note" }, "Each of these triggers a ", ui.el("code", {}, "navigate"), " event."),
      ui.el(
        "div",
        { class: "side-buttons" },
        ...ways.map((way) => {
          const button = ui.state.value[way.id]
          return button.render({}, () =>
            Button.Root(ui, button, { attrs: { id: way.id, on: { click: () => way.run(panel) } } }, way.label),
          )
        }),
      ),
      ui.el(
        "p",
        { class: "side-note" },
        "The panel invalidates project data in the same ",
        ui.el("code", {}, "Store"),
        " the router reads from.",
      ),
      ui.el("p", { class: "side-note result", id: "navigate-result" }, told),
    ),
)

/** The panel, as the sidebar draws it. */
const panelView = Page.screen()((_, ui) =>
  ui.el(
    "div",
    { class: "panel" },
    RouterState(ui, {}),
    Session(ui, {}),
    CommitMode(ui, {}),
    CacheStorage(ui, {}),
    NextRequest(ui, {}),
    OtherWays(ui, {}),
  ),
)

// The panel's services -------------------------------------------------------------

/** The panel drawn in `host`, wired to the router and to the demo's services. It runs
 * for as long as its scope: closed (a hot reload), it is taken out and every fiber it
 * started stops. */
export const panel = (host: () => Option.Option<Element>) =>
  Effect.gen(function* () {
    const router = yield* AppRouter
    const nextScenario = yield* NextScenario
    const signedIn = yield* SignedIn
    const holdAlice = yield* HoldAlice
    // What the panel's buttons start reads the program's services.
    const services = yield* Effect.context<NextScenario | Store.Ports>()
    const withServices = <A, E>(effect: Effect.Effect<A, E, NextScenario | Store.Ports>) =>
      Effect.provideContext(effect, services)
    const { mode } = yield* BrowserNavigation
    const native = Navigation.hasNativePrecommit()

    const line = yield* SubscriptionRef.make<RouterLine>({ path: "", source: "", pending: "" })
    const scenario = yield* SubscriptionRef.make<Scenario>("success")
    const told = yield* SubscriptionRef.make("")

    const shape: PanelShape = {
      mode,
      native,
      line,
      scenario,
      user: signedIn,
      hold: holdAlice,
      told,
      // What the next project load does: a Ref the loader reads.
      chooseScenario: decided(Scenario, (next) =>
        Effect.andThen(SubscriptionRef.set(scenario, next), Ref.set(nextScenario, next)),
      ),
      // Alice or Bob: the router follows the change at once, on the page it is on.
      signIn: decided(DemoUser, (user) =>
        Effect.andThen(
          Effect.sync(() => (document.cookie = `demo-user=${user}; path=/; samesite=lax`)),
          SubscriptionRef.set(signedIn, user),
        ),
      ),
      // While on, Alice's inbox answers only when it is off: her late answer, after Bob
      // signed in, is never shown.
      holdAlice: (held) => SubscriptionRef.set(holdAlice, held),
      chooseCommit: decided(NavigationMode, keptForReload(PREFERENCE_KEY)),
      chooseStorage: decided(Storage, keptForReload(STORAGE_KEY)),
      clearStorage: Effect.sync(() => {
        for (const area of [sessionStorage, localStorage]) {
          for (const key of Object.keys(area))
            if (key.startsWith("adeptus") && key !== STORAGE_KEY && key !== PREFERENCE_KEY) area.removeItem(key)
        }
        location.reload()
      }),
      viaNavigation: Effect.sync(() => {
        // Not the router's API: the browser's own, which the router hears like any other.
        const move = window.navigation.navigate(AppRouter.tree.href(project, { id: orbitId }))
        move.committed?.catch(() => undefined)
        move.finished?.catch(() => undefined)
      }),
      viaLocation: Effect.sync(() => {
        location.href = AppRouter.tree.href(project, { id: prismId })
      }),
      viaRouter: Effect.andThen(
        SubscriptionRef.set(told, "router.navigate(…) in progress"),
        withServices(router.navigate(AppRouter.tree.href(project, { id: atlasId }))).pipe(
          Effect.match({
            onSuccess: (result) => `router.navigate → ${result._tag} ${result.href}`,
            onFailure: (error) => `router.navigate → ${error._tag}: ${error.message}`,
          }),
          Effect.flatMap((text) => SubscriptionRef.set(told, text)),
        ),
      ),
      back: Effect.ignore(withServices(router.back)),
      reload: Effect.ignore(withServices(router.reload)),
      // Every project made old from outside the router, in the store it reads: the one
      // on screen is loaded again behind what is shown.
      invalidateProjects: Effect.andThen(
        SubscriptionRef.set(told, "Called ProjectById.invalidateAll on the app’s Store"),
        Effect.ignore(withServices(ProjectById.invalidateAll)),
      ),
    }

    yield* Option.match(host(), {
      onNone: () => Effect.logError("The panel has no element to be drawn in"),
      onSome: (element) => mountIn<Panel>(element, panelView).pipe(Effect.provideService(Panel, shape)),
    })

    // The status bar ----------------------------------------------------------
    let shown = -1
    let actionsSeen = (yield* router.state).actions
    const status = (state: Effect.Success<typeof router.state>) => {
      const screen = state.screen
      const changed =
        Predicate.isNotNullish(state.linkFailure) || screen.screenId !== shown || state.actions !== actionsSeen
      shown = screen.screenId
      actionsSeen = state.actions
      return Effect.andThen(
        SubscriptionRef.set(line, {
          path: location.pathname + location.search + location.hash,
          source: {
            network: "network",
            cache: "cache",
            "stale-cache": "stale cache, revalidating",
            placeholder: "placeholder data, checking",
            stored: `from ${storage === "local" ? "localStorage" : "sessionStorage"}, revalidating`,
            persisted: "from history entry, revalidating",
          }[state.source],
          pending: state.pending
            ? `loading ${state.pending.href}`
            : screen._tag === "Loading"
              ? "loading (immediate commit)"
              : "ready",
        }),
        // A new screen, a failed link or an action spent what was chosen: the panel says so.
        Effect.when(SubscriptionRef.set(scenario, "success"), Effect.succeed(changed)),
      )
    }
    // The state now, then each change of it, for as long as the panel's scope.
    yield* Stream.runForEach(router.changes, status)
    return yield* Effect.never
  })
