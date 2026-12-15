/**
 * The DevTools panel: its views, mounted in a document, and the services they share.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { initialConnections } from "./ConnectionSelection"
import { RunShell } from "./ui/RunShell"
import {
  Boolean as Bool,
  Clock,
  Context,
  Effect,
  FiberSet,
  Layer,
  Match,
  Option,
  Result,
  SubscriptionRef,
} from "effect"
import { constVoid } from "effect/Function"
import type { Scope } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import type * as ChannelProtocol from "./ChannelProtocol"
import { describe, mountDescription, uiIn } from "@adeptus/core/renderer/template"
import type { DrawerInset } from "./Highlight"
import { Lab } from "./Lab"
import { Overhead } from "./Overhead"
import { Selection } from "./Selection"
import { DevtoolsStore } from "./Store"
import type { DevtoolsControls } from "./Store"
import { Timeline } from "./Timeline"
import { TimelineIndex } from "./TimelineIndex"
import type { InstanceSnapshot } from "./InstanceSnapshot"
import { fromRules, type Redaction } from "./ReproPack"
import { devtoolsCss } from "./Styles"
import { htmlElement } from "./ui/DomTargets"
import { DevtoolsShell } from "./ui/Shell"

type InspectionTools = NonNullable<ChannelProtocol.TabSummary["inspectionTools"]>

/**
 * Everything a mounted panel's views use.
 *
 * @since 0.2.0
 * @category DevTools
 */
export type PanelServices = DevtoolsStore | Timeline | TimelineIndex | Selection | Lab | Overhead

/**
 * A mounted panel, as the code that feeds it sees it: what it is told of the tab it
 * inspects (events, snapshots, picks, instances, tabs) and the inset of its drawer.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface Panel {
  readonly setRunStatus: (message: string) => void
  readonly event: (event: Journal.RouterEvent) => void
  readonly changed: (elements: ReadonlyArray<Element>) => void
  readonly snapshot: (snapshot: Inspector.RouterInspectionSnapshot) => void
  readonly impacted: (keys: ReadonlyArray<string>) => void
  readonly replaceEvents: (events: ReadonlyArray<Journal.RouterEvent>) => void
  readonly setClaimed: (claimed: boolean) => void
  readonly setInstances: (snapshot: InstanceSnapshot | null) => void
  readonly setTabs: (
    tabs: ReadonlyArray<ChannelProtocol.TabSummary>,
    selectedTabId: string | undefined,
    connected: boolean,
    lastSeen: number | undefined,
  ) => void
  readonly refreshDiff: () => void
  readonly setInspectionTools: (tools: InspectionTools) => void
  readonly setPicking: (picking: boolean) => void
  readonly setPicked: (info: ChannelProtocol.PickedElementInfo | null) => void
  readonly setHighlightStatus: (handleId: string, status: ChannelProtocol.HighlightStatus) => void
  readonly setTravelling: (seq: number | undefined) => void
  /** What the docked drawer covers of the window, for overlays drawn on the page. */
  readonly drawer: DrawerInset
}

/**
 * How a panel is mounted: how many events it keeps, whether it starts open, and where
 * it lives.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface PanelOptions {
  /** How many events the recording keeps, 5,000 by default. */
  readonly size?: number | undefined
  /** Whether a docked panel starts open. Closed by default. */
  readonly open?: boolean | undefined
  /** A drawer docked in the app's page, or a pop-out window of its own. Docked by default. */
  readonly mode?: "docked" | "popout" | undefined
  /** Only enable for a pop-out that owns the entire document and its styles. */
  readonly standalone?: boolean | undefined
  /** Names of the app's own secrets, beside the built-in ones: a field or query
   * parameter that matches one is withheld from a saved repro pack. */
  readonly redact?: Redaction | undefined
}

// Document-level listeners see the shadow host as the target. Protect editing,
// selection and roving focus even when the innermost widget is at its boundary.
const ownsKeys = (event: KeyboardEvent) =>
  event.composedPath().some((target) => {
    const el = htmlElement(target)
    return (
      el?.isContentEditable ||
      el?.matches(
        'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="slider"],[role="separator"],[role="tree"],[role="tablist"],[role="toolbar"],[role="radiogroup"],[role="listbox"],[role="menu"],[role="dialog"]',
      )
    )
  })

/**
 * A panel's services: its shell, the recording of `size` events, what is picked on
 * the page, the lab and the panel's own cost, each built once for the panel's lifetime.
 *
 * @since 0.2.0
 * @category DevTools
 */
export const services = (options: {
  readonly document: Document
  readonly mode: "docked" | "popout"
  readonly initialOpen: boolean
  readonly size: number
  readonly controls: DevtoolsControls
  readonly redaction: Redaction
}): Layer.Layer<PanelServices> =>
  Layer.mergeAll(Selection.layer, Overhead.layer, TimelineIndex.layer).pipe(
    Layer.provideMerge(Layer.merge(Timeline.layer({ size: options.size }), Lab.layer)),
    Layer.provideMerge(DevtoolsStore.layer(options)),
  )

/**
 * Embedded panels isolate their styles in a shadow root. A dedicated window
 * already owns its document, so SDK hit testing can see its actual elements.
 *
 * Mounts the panel in `document`, driven by `controls`. The panel and its services
 * live until the scope closes.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const mount = (
  document: Document,
  controls: DevtoolsControls,
  options: PanelOptions = {},
): Effect.Effect<Panel, never, Scope.Scope> =>
  Effect.gen(function* () {
    const mode = options.mode ?? "docked"
    const run = yield* FiberSet.makeRuntime<never>()
    const context = yield* Layer.build(
      services({
        document,
        mode,
        initialOpen: options.open ?? false,
        size: options.size ?? 5_000,
        controls,
        redaction: options.redact ?? [],
      }),
    )
    const store = Context.get(context, DevtoolsStore)
    const timeline = Context.get(context, Timeline)
    const selection = Context.get(context, Selection)
    const lab = Context.get(context, Lab)

    const ui = uiIn(context)
    const rootTree = Bool.match(controls.runId !== undefined, {
      onTrue: () => RunShell(ui, {}),
      onFalse: () => DevtoolsShell(ui, {}),
    })
    const described = Result.getOrThrow(
      describe(rootTree, { render: Option.none(), prefix: "dt", cache: Option.none() }),
    )

    // Journal bursts publish one pair of immutable snapshots. Flush before
    // observer records, and discard pending rows when switching app tabs.
    let pending: Array<Journal.RouterEvent> | undefined
    const flush = () => {
      const batch = pending
      if (batch !== undefined) {
        pending = undefined
        void run(timeline.ingestEvents(batch))
      }
    }
    const startBatch = (): Array<Journal.RouterEvent> => {
      queueMicrotask(flush)
      return []
    }

    const { surface } = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const host = document.createElement("div")
        host.setAttribute("data-adeptus-devtools", "")
        // Resizable tests event.target and elementFromPoint at document level.
        // Across a shadow boundary both resolve to the host instead of the handle.
        const surface = Bool.match(mode === "popout" && options.standalone === true, {
          onTrue: () => host,
          onFalse: () => host.attachShadow({ mode: "open" }),
        })
        const style = document.createElement("style")
        style.textContent = devtoolsCss
        const container = document.createElement("div")
        container.className = "root"
        if (mode === "popout") {
          host.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;"
          container.style.cssText = "height:100%;"
        }
        surface.append(style, container)
        document.body.append(host)

        const controller = new AbortController()
        const mounted = mountDescription(
          {
            document,
            signal: controller.signal,
            services: context,
            run: (eff: Effect.Effect<unknown, never, never>) => {
              void run(eff)
            },
            navigate: () => {},
            back: () => {},
            forward: () => {},
            urlAt: () => Option.none(),
            url: new URL(document.URL),
            href: () => "/",
            linkState: () => {},
            actionState: () => {},
            submitState: () => {},
            onPage: () => {},
            beforePage: () => {},
            retryResource: () => {},
            follow: () => {},
            store: { update: () => {}, invalidate: () => {} },
          },
          Option.none(),
          described.node,
        )
        container.append(mounted.root)

        const dialog = store.paletteDialog.instance.api
        const travel = (e: KeyboardEvent, action: Effect.Effect<void>) => {
          e.preventDefault()
          void run(action)
        }
        const canTravel = (e: KeyboardEvent) => !dialog.isOpen() && !ownsKeys(e)
        const canHideHighlight = (e: KeyboardEvent) =>
          !dialog.isOpen() &&
          selection.hasActiveHighlight() &&
          (!ownsKeys(e) || e.composedPath().some((node) => htmlElement(node)?.classList.contains("anc-tree")))
        const onKeyDown = (e: KeyboardEvent) =>
          Match.value(e.key).pipe(
            Match.when(
              () =>
                controls.runId !== undefined ||
                e.defaultPrevented ||
                e.isComposing ||
                SubscriptionRef.getUnsafe(store.claimed),
              constVoid,
            ),
            Match.when(
              (key) =>
                (e.metaKey || e.ctrlKey) &&
                !e.altKey &&
                !e.shiftKey &&
                key.toLowerCase() === "k" &&
                SubscriptionRef.getUnsafe(store.open) &&
                (e.composedPath().includes(host) || !ownsKeys(e)),
              () => {
                e.preventDefault()
                if (!e.repeat) dialog.toggle()
              },
            ),
            Match.when(
              (key) =>
                key === "Escape" &&
                canTravel(e) &&
                SubscriptionRef.getUnsafe(store.open) &&
                store.mainTabs.instance.api.getValue() === "connections" &&
                SubscriptionRef.getUnsafe(store.connections).commit !== undefined,
              () => travel(e, SubscriptionRef.set(store.connections, initialConnections)),
            ),
            Match.when(
              (key) => key === "Escape" && SubscriptionRef.getUnsafe(timeline.travelling) !== undefined && canTravel(e),
              () => travel(e, timeline.travelTo(undefined)),
            ),
            Match.when(
              (key) => key === "Escape" && canHideHighlight(e),
              () => {
                e.preventDefault()
                void run(selection.setHighlightEnabled(false))
              },
            ),
            Match.when(
              (key) =>
                (key === "ArrowLeft" || key === "ArrowRight") &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                (e.altKey || mode === "popout") &&
                SubscriptionRef.getUnsafe(store.open) &&
                canTravel(e),
              (key) =>
                travel(e, timeline.stepTravel(Bool.match(key === "ArrowLeft", { onTrue: () => -1, onFalse: () => 1 }))),
            ),
            Match.orElse(constVoid),
          )
        document.addEventListener("keydown", onKeyDown)
        return { host, surface, controller, onKeyDown }
      }),
      ({ host, controller, onKeyDown }) =>
        Effect.sync(() => {
          pending = undefined
          document.removeEventListener("keydown", onKeyDown)
          controller.abort()
          host.remove()
        }),
    )

    return {
      setRunStatus: (message) => void run(SubscriptionRef.set(store.runStatus, message)),
      event: (event) => {
        ;(pending ??= startBatch()).push(event)
      },
      changed: (elements) => {
        flush()
        void run(timeline.recordDomChange(elements))
      },
      snapshot: (snap) =>
        void run(
          Effect.gen(function* () {
            yield* lab.observe(snap)
            yield* SubscriptionRef.set(store.snapshotAt, yield* Clock.currentTimeMillis)
            yield* SubscriptionRef.set(store.snapshot, snap)
          }),
        ),
      impacted: (keys) => void run(SubscriptionRef.set(store.impactedKeys, new Set(keys))),
      replaceEvents: (events) => {
        pending = undefined
        void run(timeline.replaceEvents(events))
      },
      setClaimed: (claimed) => {
        const dialog = store.paletteDialog.instance.api
        if (claimed && dialog.isOpen()) dialog.close()
        void run(SubscriptionRef.set(store.claimed, claimed))
      },
      setInspectionTools: (tools) => void run(selection.setInspectionTools(tools)),
      setInstances: (snapshot) => {
        const branches = new Set(snapshot?.nodes.flatMap((node) => Option.toArray(Option.fromUndefinedOr(node.parent))))
        store.instanceTree.instance.api.setExpanded([...branches])
        void run(SubscriptionRef.set(store.instances, snapshot))
      },
      setTabs: (tabs, selectedTabId, connected, lastSeen) =>
        void run(
          Effect.gen(function* () {
            const previous = yield* SubscriptionRef.get(store.popoutTabs)
            const selected = tabs.find((tab) => tab.tabId === selectedTabId)
            const tools = Match.value({ connected, changed: selectedTabId !== previous.selectedTabId }).pipe(
              Match.when({ connected: false }, () => ({ picking: false, xray: false })),
              Match.when({ changed: true }, () => selected?.inspectionTools ?? { picking: false, xray: false }),
              Match.orElse(() => selected?.inspectionTools),
            )
            yield* Option.match(Option.fromUndefinedOr(tools), {
              onSome: selection.setInspectionTools,
              onNone: () => Effect.void,
            })
            // A pack saved here withholds what the selected app withholds.
            if (selected !== undefined) yield* SubscriptionRef.set(store.redaction, fromRules(selected.redact ?? []))
            yield* SubscriptionRef.set(store.popoutTabs, { tabs, selectedTabId, connected, lastSeen })
            const changed = selectedTabId !== previous.selectedTabId || connected !== previous.connected
            yield* Effect.when(SubscriptionRef.set(store.instances, null), Effect.succeed(changed))
            if (changed && connected && store.mainTabs.instance.api.getValue() === "instances")
              controls.requestInstances()
          }),
        ),
      refreshDiff: () => void run(SubscriptionRef.update(timeline.diffRevision, (revision) => revision + 1)),
      setPicking: (active) => void run(SubscriptionRef.set(selection.picking, active)),
      setHighlightStatus: (handleId, status) => void run(selection.setHighlightStatus(handleId, status)),
      setPicked: (info) => {
        // The renderer reuses the scrolling containers. Reveal the new
        // selection's header, preserving the reading position on live edits.
        if (info?.focusId !== undefined || (info !== null && !info.ancestors?.length)) {
          for (const viewport of surface.querySelectorAll(
            ".xray-card, .detail-col .ui-scroll-viewport, .ui-tabs-root.docked .ui-tab-panel:has(.main-col)",
          ))
            viewport.scrollTop = 0
        }
        void run(selection.setPicked(info))
      },
      setTravelling: (seq) => void run(SubscriptionRef.set(timeline.travelling, seq)),
      drawer: {
        current: () => SubscriptionRef.getUnsafe(store.drawerInset),
        changes: SubscriptionRef.changes(store.drawerInset),
      },
    }
  })
