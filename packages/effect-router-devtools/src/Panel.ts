import { Context, Effect, FiberSet, Option, Result, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import type { Inspector, Journal } from "effect-router"
import { describe, mountDescription, uiIn } from "effect-router/renderer/template"
import { DevtoolsStore, makeStore } from "./Store"
import type { DevtoolsControls } from "./Store"
import { devtoolsCss } from "./Styles"
import { DevtoolsShell } from "./ui/Shell"

export interface Panel {
  readonly event: (event: Journal.RouterEvent) => void
  readonly changed: (elements: ReadonlyArray<Element>) => void
  readonly snapshot: (snapshot: Inspector.RouterInspectionSnapshot) => void
  readonly impacted: (keys: ReadonlyArray<string>) => void
  readonly replaceEvents?: (events: ReadonlyArray<Journal.RouterEvent>) => void
  readonly setClaimed?: (claimed: boolean) => void
  readonly setTabs?: (
    tabs: ReadonlyArray<Inspector.TabSummary>,
    selectedTabId: string | undefined,
    connected: boolean,
    lastSeen: number | undefined,
  ) => void
  readonly refreshDiff?: () => void
  readonly setPicking?: (picking: boolean) => void
  readonly setPicked?: (info: Inspector.PickedElementInfo | null) => void
  readonly setTravelling?: (seq: number | undefined) => void
}

export interface PanelOptions {
  readonly size?: number | undefined
  readonly open?: boolean | undefined
  readonly mode?: "docked" | "popout" | undefined
}

/**
 * Mounts the declarative `effect-router-ui` DevTools shell inside a Shadow DOM host,
 * wired to `DevtoolsStore` (`SubscriptionRef`s + scoped `Tabs` / `SegmentedControl` / `Switch`).
 */
export const mount = (
  document: Document,
  controls: DevtoolsControls,
  options: PanelOptions = {},
): Effect.Effect<Panel, never, Scope.Scope> =>
  Effect.gen(function*() {
    const mode = options.mode ?? "docked"
    const run = yield* FiberSet.makeRuntime<never>()
    const store = yield* makeStore({
      document,
      mode,
      initialOpen: options.open ?? false,
      size: options.size ?? 5_000,
      controls,
    })

    const services = Context.make(DevtoolsStore, store) as unknown as Context.Context<never>
    const ui = uiIn(services)
    const rootTree = DevtoolsShell(ui, {})
    const described = Result.getOrThrow(
      describe(rootTree, { render: Option.none(), prefix: "dt", cache: Option.none() }),
    )

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const host = document.createElement("div")
        host.setAttribute("data-effect-router-devtools", "")
        if (mode === "popout") {
          host.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;"
        }
        const shadow = host.attachShadow({ mode: "open" })
        const style = document.createElement("style")
        style.textContent = devtoolsCss
        const container = document.createElement("div")
        container.className = "root"
        if (mode === "popout") container.style.cssText = "height:100%;"
        shadow.append(style, container)
        document.body.append(host)

        const controller = new AbortController()
        const mounted = mountDescription(
          {
            document,
            signal: controller.signal,
            services,
            run: (eff: Effect.Effect<unknown, never, never>) => { void run(eff) },
            navigate: () => {},
            back: () => {},
            forward: () => {},
            urlAt: () => Option.none(),
            link: () => "/",
            store: {} as never,
          } as unknown as Parameters<typeof mountDescription>[0],
          Option.none(),
          described.node,
        )
        container.append(mounted.root)

        const onKeyDown = (e: KeyboardEvent) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault()
            void run(SubscriptionRef.update(store.paletteOpen, (open) => !open))
            return
          }
          const target = e.target as HTMLElement | null
          if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
            if (e.key === "Escape") {
              void run(SubscriptionRef.set(store.paletteOpen, false))
            }
            return
          }
          if (e.key === "Escape") {
            if (SubscriptionRef.getUnsafe(store.paletteOpen)) {
              void run(SubscriptionRef.set(store.paletteOpen, false))
            } else {
              void run(store.travelTo(undefined))
            }
          } else if (e.key === "ArrowLeft" && (e.altKey || mode === "popout")) {
            void run(store.stepTravel(-1))
          } else if (e.key === "ArrowRight" && (e.altKey || mode === "popout")) {
            void run(store.stepTravel(1))
          }
        }
        document.addEventListener("keydown", onKeyDown)
        return { host, controller, onKeyDown }
      }),
      ({ host, controller, onKeyDown }) =>
        Effect.sync(() => {
          document.removeEventListener("keydown", onKeyDown)
          controller.abort()
          host.remove()
        }),
    )

    return {
      event: (event) => void run(store.ingestEvent(event)),
      changed: (elements) => void run(store.recordDomChange(elements)),
      snapshot: (snap) =>
        void run(
          Effect.andThen(
            SubscriptionRef.set(store.snapshot, snap),
            SubscriptionRef.set(store.snapshotAt, Date.now()),
          ),
        ),
      impacted: (keys) => void run(SubscriptionRef.set(store.impactedKeys, new Set(keys))),
      replaceEvents: (events) => void run(store.replaceEvents(events)),
      setClaimed: (claimed) => void run(SubscriptionRef.set(store.claimed, claimed)),
      setTabs: (tabs, selectedTabId, connected, lastSeen) =>
        void run(SubscriptionRef.set(store.popoutTabs, { tabs, selectedTabId, connected, lastSeen })),
      refreshDiff: () => {
        // Trigger re-read of selectedEntry so diff updates
        void run(SubscriptionRef.update(store.selectedEntry, (cur) => (cur ? { ...cur } : cur)))
      },
      setPicking: (active) => void run(SubscriptionRef.set(store.picking, active)),
      setPicked: (info) => void run(store.setPicked(info)),
      setTravelling: (seq) => void run(SubscriptionRef.set(store.travelling, seq)),
    }
  })
