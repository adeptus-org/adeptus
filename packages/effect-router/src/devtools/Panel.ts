import { Effect } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import type { ChaosRule } from "../core/inspector/Chaos"
import type { RouterInspectionSnapshot, StateDiffEntry } from "../core/inspector/Inspector"
import type { PickedElementInfo, TabSummary } from "../core/inspector/ChannelProtocol"
import { diagnoseNavigation } from "../core/inspector/Diagnostics"
import { collapseSpans, computeRulerTicks, formatHrefSegments, formatMs, parseReadableKey } from "../core/inspector/Trace"
import { icon } from "./Icons"
import type { IconName } from "./Icons"
import { renderJson } from "./JsonView"
import { rowOf } from "./Rows"
import type { Kind, Row } from "./Rows"
import { css } from "./Styles"
import { renderAgentTab, renderCacheTab, renderLabTab, renderRoutesTab } from "./Tabs"

export interface Panel {
  readonly event: (event: RouterEvent) => void
  readonly changed: (elements: ReadonlyArray<Element>) => void
  readonly snapshot: (snapshot: RouterInspectionSnapshot) => void
  readonly impacted: (keys: ReadonlyArray<string>) => void
  /** Replaces all events (used when pop-out switches tabs or receives History backfill). */
  readonly replaceEvents?: (events: ReadonlyArray<RouterEvent>) => void
  /** Marks this app tab as currently controlled by a pop-out window ("In another tab" pill). */
  readonly setClaimed?: (claimed: boolean) => void
  /** Updates the multi-tab presence list in pop-out mode. */
  readonly setTabs?: (tabs: ReadonlyArray<TabSummary>, selectedTabId: string | undefined, connected: boolean, lastSeen: number | undefined) => void
  /** Re-renders state diff drawer once an async remote diff arrives. */
  readonly refreshDiff?: () => void
  /** Updates whether the DOM element picker is currently active. */
  readonly setPicking?: (picking: boolean) => void
  /** Shows the Element X-Ray card for a picked DOM element (or clears it when null). */
  readonly setPicked?: (info: PickedElementInfo | null) => void
}

export interface PanelOptions {
  readonly size?: number | undefined
  readonly open?: boolean | undefined
  readonly mode?: "docked" | "popout" | undefined
}

export interface Controls {
  readonly invalidate: (key: string) => void
  readonly simulateInvalidate?: ((key: string) => void) | undefined
  readonly navigate?: ((href: string) => void) | undefined
  readonly back?: (() => void) | undefined
  readonly forward?: (() => void) | undefined
  readonly reload: () => void
  readonly travel: (seq: number) => void
  readonly resume: () => void
  readonly diffAt?: ((fromSeq: number, toSeq: number) => ReadonlyArray<StateDiffEntry>) | undefined
  readonly recording: (use: (json: string) => void) => void
  readonly vitestTest?: ((use: (code: string) => void) => void) | undefined
  readonly refreshSnapshot?: (() => void) | undefined
  readonly setChaosRule?: ((rule: ChaosRule) => void) | undefined
  readonly removeChaosRule?: ((id: string) => void) | undefined
  readonly clearChaosRules?: (() => void) | undefined
  readonly releaseHeld?: ((id: string) => void) | undefined
  readonly releaseAllHeld?: (() => void) | undefined
  /** Opens the BroadcastChannel pop-out window (docked mode). */
  readonly popout?: (() => void) | undefined
  /** Docks back from a pop-out window or brings the panel back into the app tab. */
  readonly dockBack?: (() => void) | undefined
  /** Selects an app tab in pop-out mode. */
  readonly selectTab?: ((tabId: string) => void) | undefined
  /** Toggles "Follow the focused tab" in pop-out mode. */
  readonly setFollowFocused?: ((follow: boolean) => void) | undefined
  /** Toggles the interactive DOM element picker on the app page (works locally & over BroadcastChannel). */
  readonly togglePick?: ((active: boolean) => void) | undefined
  /** Live-edits props on a mounted `Page.component` instance. */
  readonly setComponentProps?: ((handleId: string, props: unknown) => void) | undefined
  /** Resets live-edited props on a mounted `Page.component` instance. */
  readonly resetComponentProps?: ((handleId: string) => void) | undefined
  /** Updates a `SubscriptionRef` followed by a mounted `Page.component`. */
  readonly setComponentFollow?: ((handleId: string, name: string, value: unknown) => void) | undefined
  /** Re-mounts a mounted `Page.ref` element binding. */
  readonly remountRef?: ((handleId: string) => void) | undefined
  /** Forces a `ui.stream` region into `"loading"` (suspended), `"error"`, or back to `"live"`. */
  readonly overrideRegionState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
  /** Live-edits `page.data` on a mounted `Page.template` view (layout or page). */
  readonly setTemplateData?: ((handleId: string, data: unknown) => void) | undefined
  /** Resets live-edited `page.data` on a mounted `Page.template` view. */
  readonly resetTemplateData?: ((handleId: string) => void) | undefined
  /** Forces the mounted route screen into `"loading"` (`loadingView`), `"error"` (`errorView`), or back to `"live"` (`Ready`). */
  readonly overrideScreenState?: ((handleId: string, mode: "live" | "loading" | "error") => void) | undefined
}

type TabId = "timeline" | "cache" | "lab" | "routes" | "agent"

interface Entry {
  readonly seq: string
  readonly at: number
  readonly row: Row
  readonly raw: unknown
  readonly boundary: boolean
  readonly key?: string | undefined
  readonly route?: string | undefined
  readonly journalSeq?: number | undefined
  readonly causedBySeq?: number | undefined
  readonly groupHeader?: {
    readonly verb: string
    readonly href: string
    readonly by?: string | undefined
    readonly navId?: number | undefined
  } | undefined
}

const KIND_META: ReadonlyArray<{ readonly kind: Kind; readonly label: string; readonly color: string }> = [
  { kind: "navigation", label: "nav", color: "var(--k-nav)" },
  { kind: "load", label: "loads", color: "var(--k-load)" },
  { kind: "action", label: "actions", color: "var(--k-action)" },
  { kind: "cache", label: "cache", color: "var(--k-cache)" },
  { kind: "guard", label: "guards", color: "var(--k-guard)" },
  { kind: "optimistic", label: "optimistic", color: "var(--k-opt)" },
  { kind: "hydration", label: "ssr", color: "var(--k-ssr)" },
  { kind: "dom", label: "dom", color: "var(--k-dom)" },
  { kind: "scope", label: "scopes", color: "var(--k-guard)" },
]

const colorOf = (kind: Kind): string => KIND_META.find((k) => k.kind === kind)?.color ?? "var(--text-3)"

const summary = (elements: ReadonlyArray<Element>) => {
  const counts = new Map<string, number>()
  for (const element of elements) {
    const name = element.tagName.toLowerCase() + (element.id ? `#${element.id}` : "")
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts, ([name, count]) => count > 1 ? `${name}×${count}` : name).join(", ")
}

const fmtDuration = (ms: number | undefined): string => {
  if (ms === undefined) return ""
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms)}ms`
}

export const mount = (document: Document, controls: Controls, options: PanelOptions = {}): Effect.Effect<Panel, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const size = Math.max(1, options.size ?? 500)
      const isPopout = options.mode === "popout"
      const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
        const element = document.createElement(tag)
        if (className) element.className = className
        if (text !== undefined) element.textContent = text
        return element
      }

      const host = make("div")
      host.setAttribute("data-effect-router-devtools", "")
      const shadow = host.attachShadow({ mode: "open" })
      const style = make("style", undefined, css)
      const root = make("div", "root")
      const launcher = make("button", "launcher")
      const sheet = make("section", `sheet${isPopout ? " popout open" : ""}`)
      shadow.append(style, root)
      if (!isPopout) root.append(launcher)
      root.append(sheet)

      const entries: Array<Entry> = []
      const rawEvents: Array<RouterEvent> = []
      const shown = new Set<Kind>(KIND_META.map((k) => k.kind))
      const collapsedGroups = new Set<string>()
      const expandedCacheKeys = new Set<string>()
      const navigations = new Map<number, number>()
      const actionStarts = new Map<number, number>()
      let open = isPopout || options.open === true
      let claimedByPopout = false
      let activeTab: TabId = "timeline"
      let paused = false
      let flash = true
      let failures = 0
      let origin: number | undefined
      let lastAt = 0
      let lastJournalSeq = 0
      let scheduled = false
      let travelling: number | undefined
      let selectedEntry: Entry | undefined
      let showRawJson = false
      let searchQuery = ""
      let moreOpen = false
      let tabMenuOpen = false
      let latestSnapshot: RouterInspectionSnapshot | null = null
      let impactedKeys = new Set<string>()
      let picking = false
      let pickedInfo: PickedElementInfo | null = null
      let inspectorTab: "element" | "event" = "event"
      let selectedAncestorId: string | undefined
      let timelineView: "spans" | "events" = "spans"
      let scaleMode: "fit" | "shared" = "fit"
      // Pop-out multi-tab state
      let knownTabs: ReadonlyArray<TabSummary> = []
      let selectedTabId: string | undefined
      let tabConnected = true
      let tabLastSeen: number | undefined
      let followFocused = false

      const downloadText = (filename: string, mime: string, text: string) => {
        const view = document.defaultView
        const link = make("a")
        link.download = filename
        link.href = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`
        root.append(link)
        link.click()
        link.remove()
        void view?.navigator.clipboard?.writeText(text).catch(() => undefined)
      }

      const travelTo = (seq: number | undefined) => {
        travelling = seq
        if (seq === undefined) controls.resume()
        else controls.travel(seq)
        draw()
      }

      const stepTravel = (delta: number) => {
        const seqs = entries.map((e) => e.journalSeq).filter((s): s is number => s !== undefined && s > 0)
        if (seqs.length === 0) return
        const cur = travelling ?? seqs.at(-1)!
        const idx = seqs.findIndex((s) => s >= cur)
        const nextIdx = Math.max(0, Math.min(seqs.length - 1, (idx === -1 ? seqs.length - 1 : idx) + delta))
        const target = seqs[nextIdx]!
        if (delta > 0 && nextIdx === seqs.length - 1 && travelling !== undefined) travelTo(undefined)
        else travelTo(target)
      }

      // Keyboard shortcuts (←/→ step, Esc back to live) when open
      const onKeyDown = (e: KeyboardEvent) => {
        if (!open) return
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
        if (e.key === "Escape" && travelling !== undefined) {
          e.preventDefault()
          travelTo(undefined)
        } else if (e.key === "ArrowLeft") {
          e.preventDefault()
          stepTravel(-1)
        } else if (e.key === "ArrowRight" && travelling !== undefined) {
          e.preventDefault()
          stepTravel(1)
        }
      }
      document.addEventListener("keydown", onKeyDown)

      launcher.addEventListener("click", () => {
        if (claimedByPopout) {
          controls.dockBack?.()
          claimedByPopout = false
          open = true
        } else {
          open = !open
          failures = 0
        }
        if (open) controls.refreshSnapshot?.()
        draw()
      })

      const paintLauncher = () => {
        if (isPopout) return
        const badge = make("span", "brand-badge")
        badge.append(icon(document, "router", 14))
        const heldCount = latestSnapshot?.held.length ?? 0
        if (claimedByPopout) {
          const children: Array<Node> = [badge, make("span", undefined, "In another tab")]
          if (heldCount > 0) {
            const p = make("span", "pill-warn")
            p.append(icon(document, "pause", 10), String(heldCount))
            children.push(p)
          }
          if (failures > 0) {
            const p = make("span", "pill-bad")
            p.append(`✕ ${failures}`)
            children.push(p)
          }
          const dock = make("span", "dock-btn")
          dock.title = "Bring panel back to this tab"
          dock.append(icon(document, "dock", 12))
          children.push(dock)
          launcher.replaceChildren(...children)
          return
        }
        const children: Array<Node> = [badge, make("span", "count", String(entries.length))]
        if (failures > 0) children.push(make("span", "pill-bad", `✕ ${failures}`))
        if (heldCount > 0) {
          const p = make("span", "pill-warn")
          p.append(icon(document, "pause", 10), `${heldCount} held`)
          children.push(p)
        }
        if (travelling !== undefined) {
          const p = make("span", "pill-warn")
          p.append(icon(document, "history", 11), `#${travelling}`)
          children.push(p)
        }
        launcher.replaceChildren(...children)
      }

      const tabActions = {
        invalidate: (key: string) => controls.invalidate(key),
        simulateInvalidate: (key: string) => controls.simulateInvalidate?.(key),
        setChaosRule: (rule: ChaosRule) => controls.setChaosRule?.(rule),
        removeChaosRule: (id: string) => controls.removeChaosRule?.(id),
        clearChaosRules: () => controls.clearChaosRules?.(),
        releaseHeld: (id: string) => controls.releaseHeld?.(id),
        releaseAllHeld: () => controls.releaseAllHeld?.(),
        refresh: () => controls.refreshSnapshot?.(),
        copyVitest: controls.vitestTest
          ? () => controls.vitestTest?.((code) => downloadText("effect-router-replay.test.ts", "text/plain", code))
          : undefined,
      }

      const buildDockedHeader = (): HTMLElement => {
        const head = make("header", "head")
        const brand = make("span", "brand-icon")
        brand.append(icon(document, "router", 15))
        const titleWrap = make("div", "title-wrap")
        const curHref = latestSnapshot?.href ?? document.location?.pathname ?? "/"
        titleWrap.append(make("span", "title", "Router"), make("span", "subtitle", curHref))

        const actions = make("div", "head-actions")
        if (controls.togglePick) {
          const pickBtn = make("button", `icon-btn${picking ? " on" : ""}`)
          pickBtn.title = picking ? "Cancel element picker (Esc)" : "Pick element on page to inspect its route & data"
          pickBtn.append(icon(document, "target", 14))
          pickBtn.addEventListener("click", () => {
            picking = !picking
            controls.togglePick?.(picking)
            draw()
          })
          actions.append(pickBtn)
        }
        const pauseBtn = make("button", `icon-btn${paused ? " on" : ""}`)
        pauseBtn.title = paused ? "Resume recording" : "Pause recording"
        pauseBtn.append(icon(document, paused ? "play" : "pause", 14))
        pauseBtn.addEventListener("click", () => { paused = !paused; draw() })

        const labBtn = make("button", `icon-btn${activeTab === "lab" ? " on" : ""}`)
        labBtn.title = "Chaos & Optimistic Lab"
        labBtn.append(icon(document, "lab", 14))
        labBtn.addEventListener("click", () => {
          activeTab = "lab"
          controls.refreshSnapshot?.()
          draw()
        })

        const expBtn = make("button", "icon-btn")
        expBtn.title = "Export recording JSON"
        expBtn.append(icon(document, "download", 14))
        expBtn.addEventListener("click", () => controls.recording((json) => downloadText("effect-router-recording.json", "application/json", json)))

        const moreBtn = make("button", `icon-btn${moreOpen ? " on" : ""}`)
        moreBtn.title = "More actions"
        moreBtn.append(icon(document, "more", 14))
        moreBtn.addEventListener("click", (e) => {
          e.stopPropagation()
          moreOpen = !moreOpen
          draw()
        })

        const closeBtn = make("button", "icon-btn")
        closeBtn.title = "Close devtools"
        closeBtn.append(icon(document, "close", 14))
        closeBtn.addEventListener("click", () => { open = false; moreOpen = false; draw() })

        actions.append(pauseBtn, labBtn, expBtn, moreBtn, closeBtn)

        if (moreOpen) {
          const pop = make("div", "popover")
          if (controls.popout) {
            const b = make("button")
            b.append(icon(document, "popout", 13), "Pop out to window")
            b.addEventListener("click", () => { moreOpen = false; controls.popout?.(); draw() })
            pop.append(b)
          }
          if (controls.vitestTest) {
            const b = make("button")
            b.append(icon(document, "lab", 13), "Copy as Vitest test")
            b.addEventListener("click", () => {
              moreOpen = false
              controls.vitestTest?.((code) => downloadText("effect-router-replay.test.ts", "text/plain", code))
              draw()
            })
            pop.append(b)
          }
          const rel = make("button")
          rel.append(icon(document, "refresh", 13), "Reload screen")
          rel.addEventListener("click", () => { moreOpen = false; controls.reload(); draw() })
          const fl = make("button")
          fl.append(icon(document, "bolt", 13), flash ? "Disable DOM flash" : "Enable DOM flash")
          fl.addEventListener("click", () => { moreOpen = false; flash = !flash; draw() })
          const clr = make("button")
          clr.append(icon(document, "trash", 13), "Clear timeline")
          clr.addEventListener("click", () => {
            moreOpen = false
            entries.length = 0
            rawEvents.length = 0
            failures = 0
            lastJournalSeq = 0
            selectedEntry = undefined
            travelling = undefined
            controls.resume()
            draw()
          })
          pop.append(rel, fl, clr)
          actions.append(pop)
        }

        head.append(brand, titleWrap, actions)
        return head
      }

      const buildPopoutBar = (): HTMLElement => {
        const bar = make("div", "popout-bar")
        const brand = make("span", "brand-icon")
        brand.append(icon(document, "router", 15))
        bar.append(brand, make("strong", undefined, "Router"))

        // Tab picker (08-popout-timeline.png + 09-popout-states.png)
        const pickerWrap = make("div", "tab-picker-wrap")
        const activeTabInfo = knownTabs.find((t) => t.tabId === selectedTabId)
        const idx = Math.max(0, knownTabs.findIndex((t) => t.tabId === selectedTabId))
        const pickerBtn = make("button", "tab-picker-btn")
        pickerBtn.append(
          make("span", tabConnected ? "dot-live" : "dot-lost"),
          make("span", undefined, activeTabInfo?.title || "App tab"),
          make("span", "meta-txt", knownTabs.length > 0 ? `tab ${idx + 1} of ${knownTabs.length}` : "waiting…"),
        )
        pickerBtn.addEventListener("click", (e) => {
          e.stopPropagation()
          tabMenuOpen = !tabMenuOpen
          draw()
        })
        pickerWrap.append(pickerBtn)

        if (tabMenuOpen) {
          const menu = make("div", "tab-menu")
          if (knownTabs.length === 0) {
            menu.append(make("div", "empty", "No app tabs announced yet."))
          } else {
            for (const tab of knownTabs) {
              const itemBtn = make("button", `tab-menu-item${tab.tabId === selectedTabId ? " active" : ""}`)
              itemBtn.append(make("span", tab.focused ? "dot-live" : "dot-lost"))
              const info = make("div", "tm-info")
              info.append(make("div", "tm-title", tab.title || tab.origin), make("div", "tm-href", tab.href))
              itemBtn.append(info, make("span", "meta-txt", tab.focused ? "live" : "idle"))
              itemBtn.addEventListener("click", () => {
                tabMenuOpen = false
                controls.selectTab?.(tab.tabId)
                draw()
              })
              menu.append(itemBtn)
            }
          }
          menu.append(make("div", "tab-menu-sep"))
          const tog = make("label", "tab-menu-toggle")
          const cb = make("input")
          cb.type = "checkbox"
          cb.checked = followFocused
          cb.addEventListener("change", () => {
            followFocused = cb.checked
            controls.setFollowFocused?.(followFocused)
          })
          tog.append(icon(document, "target", 13), "Follow the focused tab", cb)
          menu.append(tog)
          pickerWrap.append(menu)
        }
        bar.append(pickerWrap)

        // Back / Forward / Reload
        const backBtn = make("button", "icon-btn")
        backBtn.title = "Back"
        backBtn.append(icon(document, "back", 14))
        backBtn.addEventListener("click", () => controls.back?.())
        const fwdBtn = make("button", "icon-btn")
        fwdBtn.title = "Forward"
        fwdBtn.append(icon(document, "forward", 14))
        fwdBtn.addEventListener("click", () => controls.forward?.())
        const relBtn = make("button", "icon-btn")
        relBtn.title = "Reload"
        relBtn.append(icon(document, "refresh", 14))
        relBtn.addEventListener("click", () => controls.reload())
        bar.append(backBtn, fwdBtn, relBtn)

        // Interactive URL bar
        const urlBar = make("form", "url-bar")
        const urlInput = make("input")
        urlInput.value = latestSnapshot?.href ?? activeTabInfo?.href ?? "/"
        urlInput.placeholder = "/path"
        urlBar.append(urlInput, make("span", "hint", "↵ navigate the app"))
        urlBar.addEventListener("submit", (e) => {
          e.preventDefault()
          const target = urlInput.value.trim()
          if (target) controls.navigate?.(target)
        })
        bar.append(urlBar)

        // Recording pill + Pick + Vitest + Export + Dock back
        const recPill = make("button", `rec-pill${paused ? " paused" : ""}`, paused ? `Paused · ${entries.length}` : `● Recording · ${entries.length}`)
        recPill.addEventListener("click", () => { paused = !paused; draw() })
        if (controls.togglePick) {
          const pickBtn = make("button", `icon-btn${picking ? " on" : ""}`)
          pickBtn.title = picking ? "Cancel element picker" : "Pick element in app tab"
          pickBtn.append(icon(document, "target", 14))
          pickBtn.addEventListener("click", () => {
            picking = !picking
            controls.togglePick?.(picking)
            draw()
          })
          bar.append(pickBtn)
        }
        const vitBtn = make("button", "icon-btn")
        vitBtn.title = "Copy as Vitest test"
        vitBtn.append(icon(document, "lab", 14))
        vitBtn.addEventListener("click", () => controls.vitestTest?.((code) => downloadText("effect-router-replay.test.ts", "text/plain", code)))
        const expBtn = make("button", "icon-btn")
        expBtn.title = "Export recording JSON"
        expBtn.append(icon(document, "download", 14))
        expBtn.addEventListener("click", () => controls.recording((json) => downloadText("effect-router-recording.json", "application/json", json)))
        const dockBtn = make("button", "icon-btn")
        dockBtn.title = "Dock back into app tab"
        dockBtn.append(icon(document, "dock", 14))
        dockBtn.addEventListener("click", () => controls.dockBack?.())
        bar.append(recPill, vitBtn, expBtn, dockBtn)
        return bar
      }

      const buildElementInspector = (info: PickedElementInfo, inPane: boolean): HTMLElement => {
        const wrap = make("div", inPane ? "insp-body" : "xray-card")

        // 1. Picked DOM element header (`<p> p.view-description`)
        const elHead = make("div", "el-head")
        elHead.append(
          make("span", "el-tag-pill", `<${info.tagName}>`),
          make("span", "el-sel", info.selector),
        )
        if (!inPane) {
          const close = make("button", "icon-btn")
          close.style.marginLeft = "auto"
          close.title = "Dismiss Element inspector"
          close.append(icon(document, "close", 13))
          close.addEventListener("click", () => { pickedInfo = null; inspectorTab = "event"; draw() })
          elHead.append(close)
        }
        wrap.append(elHead)

        // 2. Interactive Ancestor Tree (outer-to-inner: layout -> layout -> page/template -> stream/component)
        const ancestors = info.ancestors ?? []
        const selected = ancestors.find((a) => a.id === selectedAncestorId) ?? ancestors.at(-1)
        if (ancestors.length > 0) {
          const tree = make("div", "anc-tree")
          ancestors.forEach((anc, depth) => {
            const isSel = selected?.id === anc.id
            const row = make("div", `anc-row${isSel ? " on" : ""}`)
            row.style.paddingLeft = `${8 + depth * 14}px`
            if (depth > 0) row.append(make("span", "anc-branch", "└"))
            row.append(
              make("span", "anc-name", anc.label),
              make("span", "anc-kind", anc.kind),
            )
            if (anc.hint) row.append(make("span", "anc-hint", anc.hint))
            row.addEventListener("click", () => {
              selectedAncestorId = anc.id
              draw()
            })
            tree.append(row)
          })
          wrap.append(tree)
        }

        // Resolve source metadata for the selected ancestor (or fallback to root PickedElementInfo if no ancestors)
        const src = selected?.source ?? (ancestors.length === 0 ? info : undefined)

        // 3. SOURCE section (only shown when the selected node has a route/query source)
        if (src) {
          const sec = make("div", "xray-sec")
          const sh = make("div", "xray-sec-head")
          sh.append(make("span", "xray-sec-title", "Source"))
          if (src.stale === true) {
            sh.append(make("span", "span-chip warn", "● stale"))
          } else if (src.stale === false) {
            const left = src.freshLeftMillis !== undefined ? ` ${formatMs(src.freshLeftMillis)}` : ""
            sh.append(make("span", "span-chip good", `● fresh${left}`))
          }
          sec.append(sh)

          const kv = make("div", "kv-grid")
          kv.style.marginBottom = "0"
          const rk = parseReadableKey(src.key)
          const qVal = make("div", "xray-sec-head")
          qVal.append(make("span", "kv-v", rk.name))
          for (const chip of rk.chips) qVal.append(make("span", "span-chip", chip))
          kv.append(make("span", "kv-k", "query"), qVal)

          if (src.lastLoadMillis !== undefined) {
            const originTxt = src.lastLoadOrigin === "server" ? "on the server" : "on the client"
            const seqTxt = src.lastLoadSeq !== undefined ? ` · #${src.lastLoadSeq}` : ""
            kv.append(make("span", "kv-k", "loaded"), make("span", "kv-v", `${src.lastLoadMillis}ms ${originTxt}${seqTxt}`))
          }
          if (src.serviceKeys.length > 0) {
            const svcs = make("div", "xray-sec-head")
            const shortSvcs = src.serviceKeys.map((s) => (s.includes("/") ? s.slice(s.lastIndexOf("/") + 1) : s))
            for (const s of shortSvcs.slice(0, 3)) svcs.append(make("span", "span-chip", s))
            if (shortSvcs.length > 3) svcs.append(make("span", "span-chip", `+${shortSvcs.length - 3}`))
            kv.append(make("span", "kv-k", "services"), svcs)
          }
          sec.append(kv)
          wrap.append(sec)
        }

        // 4. RENDER STATE section — ONLY shown when the selected node actually owns the route's `view`
        //    (active page) OR directly owns `ui.stream` regions. Static layouts/components do NOT show this!
        const showScreenRow = Boolean(selected?.ownsScreen && info.screen)
        const nodeRegions = selected ? selected.regions : (info.regions ?? (info.region ? [info.region] : []))
        if (showScreenRow || nodeRegions.length > 0) {
          const sec = make("div", "xray-sec")
          const sh = make("div", "xray-sec-head")
          sh.append(
            make("span", "xray-sec-title", "Render state"),
            make("span", "xray-sec-sub", "forces the view, not the data"),
          )
          sec.append(sh)

          const makeSeg = (
            current: "live" | "loading" | "error",
            onSelect: (mode: "live" | "loading" | "error") => void,
          ): HTMLElement => {
            const seg = make("div", "rs-seg")
            const opts: ReadonlyArray<readonly ["live" | "loading" | "error", string]> = [
              ["live", "Live"],
              ["loading", "Loading"],
              ["error", "Error"],
            ]
            for (const [mode, label] of opts) {
              const btn = make("button", current === mode ? `on-${mode}` : undefined, label)
              btn.addEventListener("click", () => onSelect(mode))
              seg.append(btn)
            }
            return seg
          }

          if (showScreenRow && info.screen) {
            const scr = info.screen
            const row = make("div", "rs-row")
            const dotTone = scr.override === "error" ? "bad" : scr.override === "loading" ? "warn" : "good"
            row.append(
              make("span", `rs-dot ${dotTone}`),
              make("span", "rs-name", "view"),
              make("span", "anc-kind", "whole level"),
              makeSeg(scr.override, (mode) => controls.overrideScreenState?.(scr.handleId, mode)),
            )
            sec.append(row)
          }
          for (const reg of nodeRegions) {
            const row = make("div", "rs-row")
            const dotTone = reg.override === "error" || (reg.override === "live" && reg.realState === "Failed")
              ? "bad"
              : reg.override === "loading" || (reg.override === "live" && reg.realState === "Loading")
              ? "warn"
              : "good"
            row.append(
              make("span", `rs-dot ${dotTone}`),
              make("span", "rs-name", reg.name),
            )
            if (reg.hidden) {
              const hiddenChip = make("span", "anc-kind", "hidden")
              hiddenChip.title = "Hidden in the DOM (e.g. inactive tab or display: none)"
              row.append(hiddenChip)
            }
            row.append(makeSeg(reg.override, (mode) => controls.overrideRegionState?.(reg.handleId, mode)))
            sec.append(row)
          }
          wrap.append(sec)
        }

        // Helper: tabular editable field row matching 11-popout-element-xray.png
        const renderDataTable = (
          title: string,
          obj: Record<string, unknown>,
          origObj: Record<string, unknown> | null,
          onCommitField: (key: string, nextVal: unknown) => void,
          onResetAll?: () => void,
          keyPrefix = "",
        ) => {
          const entriesList = Object.entries(obj)
          if (entriesList.length === 0) return
          const editedKeys = entriesList.filter(([k, v]) => origObj !== null && JSON.stringify(origObj[k]) !== JSON.stringify(v)).map(([k]) => k)

          const sec = make("div", "xray-sec")
          const sh = make("div", "xray-sec-head")
          sh.append(make("span", "xray-sec-title", title))
          if (editedKeys.length > 0 && onResetAll) {
            const edPill = make("span", "xray-sec-sub", `● ${editedKeys.length} edited`)
            edPill.style.color = "var(--warn)"
            const resetBtn = make("button", "btn-ghost", "Reset")
            resetBtn.style.padding = "2px 7px"
            resetBtn.addEventListener("click", onResetAll)
            sh.append(edPill, resetBtn)
          }
          sec.append(sh)

          const table = make("div", "data-table")
          for (const [k, v] of entriesList) {
            const isEdited = origObj !== null && JSON.stringify(origObj[k]) !== JSON.stringify(v)
            const row = make("div", `data-row${isEdited ? " edited" : ""}`)
            const keyCell = make("span", "data-k")
            if (isEdited) keyCell.append(make("span", "ed-dot"))
            keyCell.append(document.createTextNode(`${keyPrefix}${k}`))

            let valEl: HTMLElement
            let typeLabel: string = typeof v
            if (typeof v === "boolean") {
              typeLabel = "boolean"
              const lbl = make("label", "prop-toggle")
              const cb = document.createElement("input")
              cb.type = "checkbox"
              cb.checked = v
              const txt = make("span", undefined, String(v))
              cb.addEventListener("change", () => {
                txt.textContent = String(cb.checked)
                onCommitField(k, cb.checked)
              })
              lbl.append(cb, txt)
              valEl = lbl
            } else if (typeof v === "string" && v.startsWith("[Function")) {
              typeLabel = "fn"
              valEl = make("span", "prop-ro", v)
            } else if (typeof v === "string" || typeof v === "number") {
              typeLabel = k === "id" ? "key" : typeof v === "string" && v.length > 40 ? "text" : typeof v
              const input = document.createElement("input")
              input.className = `prop-in${typeof v === "number" ? " num" : ""}`
              input.type = typeof v === "number" ? "number" : "text"
              input.value = String(v)
              const commit = () => {
                const next = typeof v === "number" ? Number(input.value) : input.value
                if (typeof v === "number" && Number.isNaN(next)) {
                  input.classList.add("err")
                  return
                }
                input.classList.remove("err")
                if (next !== v) onCommitField(k, next)
              }
              input.addEventListener("keydown", (e) => {
                if (e.key === "Enter") { e.preventDefault(); commit(); input.blur() }
              })
              input.addEventListener("blur", commit)
              valEl = input
            } else {
              typeLabel = Array.isArray(v) ? "array" : v === null ? "null" : "json"
              const input = document.createElement("input")
              input.className = "prop-in"
              input.value = JSON.stringify(v)
              const commit = () => {
                try {
                  const parsed: unknown = JSON.parse(input.value)
                  input.classList.remove("err")
                  onCommitField(k, parsed)
                } catch {
                  input.classList.add("err")
                }
              }
              input.addEventListener("keydown", (e) => {
                if (e.key === "Enter") { e.preventDefault(); commit(); input.blur() }
              })
              input.addEventListener("blur", commit)
              valEl = input
            }

            const typeCell = make("span", "data-type", typeLabel)
            if (isEdited && origObj) {
              const undo = make("button", "data-undo", "↶")
              undo.title = `Revert ${k}`
              undo.addEventListener("click", () => onCommitField(k, origObj[k]))
              typeCell.append(undo)
            }
            row.append(keyCell, valEl, typeCell)
            table.append(row)
          }
          sec.append(table)
          wrap.append(sec)
        }

        // 5. DATA (for selected Template) or PROPS / FOLLOWS (for selected Component)
        const tpl = selected?.template
        if (tpl) {
          const dataObj = typeof tpl.data === "object" && tpl.data !== null && !Array.isArray(tpl.data)
            ? tpl.data as Record<string, unknown>
            : null
          const origObj = typeof tpl.originalData === "object" && tpl.originalData !== null && !Array.isArray(tpl.originalData)
            ? tpl.originalData as Record<string, unknown>
            : null
          if (dataObj) {
            renderDataTable(
              `Data · ${tpl.routeId}`,
              dataObj,
              origObj,
              (k, nextVal) => controls.setTemplateData?.(tpl.handleId, { ...dataObj, [k]: nextVal }),
              () => controls.resetTemplateData?.(tpl.handleId),
            )
          }
        }

        const cmp = selected?.component
        if (cmp) {
          const propsObj = typeof cmp.props === "object" && cmp.props !== null && !Array.isArray(cmp.props)
            ? cmp.props as Record<string, unknown>
            : null
          const origProps = typeof cmp.originalProps === "object" && cmp.originalProps !== null && !Array.isArray(cmp.originalProps)
            ? cmp.originalProps as Record<string, unknown>
            : null
          if (propsObj && Object.keys(propsObj).length > 0) {
            renderDataTable(
              "Props",
              propsObj,
              origProps,
              (k, nextVal) => controls.setComponentProps?.(cmp.handleId, { ...propsObj, [k]: nextVal }),
              () => controls.resetComponentProps?.(cmp.handleId),
            )
          }
          if (Object.keys(cmp.follows).length > 0) {
            renderDataTable(
              "Refs · SubscriptionRef",
              cmp.follows,
              null,
              (k, nextVal) => controls.setComponentFollow?.(cmp.handleId, k, nextVal),
            )
          }
        }

        // 6. ELEMENT REF (`Page.ref`) if mounted on picked element
        if (info.ref) {
          const refInfo = info.ref
          const sec = make("div", "xray-sec")
          const sh = make("div", "xray-sec-head")
          sh.append(
            make("span", "xray-sec-title", "Element ref"),
            make("span", `span-chip ${refInfo.active ? "good" : "bad"}`, refInfo.active ? "Scope active" : "disposed"),
          )
          const remountBtn = make("button", "btn-ghost")
          remountBtn.style.marginLeft = "auto"
          remountBtn.append(icon(document, "refresh", 12), "Remount")
          remountBtn.addEventListener("click", () => controls.remountRef?.(refInfo.handleId))
          sh.append(remountBtn)
          sec.append(sh)
          if (refInfo.capture !== undefined) {
            sec.append(make("span", "prop-ro", `capture: ${JSON.stringify(refInfo.capture)}`))
          }
          wrap.append(sec)
        }

        // 7. Footer Action Bar (Invalidate, Hold, +1.5s, Fail, Travel #N)
        if (src) {
          const foot = make("div", "xray-footer")
          const inv = make("button", "btn-ghost")
          inv.append(icon(document, "refresh", 12), "Invalidate")
          inv.addEventListener("click", () => controls.invalidate(src.key))
          foot.append(inv)
          const rulesForRoute = (latestSnapshot?.rules ?? []).filter((r) => r.enabled !== false && r.target === "loader" && (r.match === src.routeId || r.match === src.key))
          const activeHold = rulesForRoute.find((r) => r.hold === true)
          const activeDelay = rulesForRoute.find((r) => (r.delayMillis ?? 0) > 0)
          const activeFail = rulesForRoute.find((r) => r.fail !== undefined)
          if (controls.setChaosRule) {
            const hold = make("button", activeHold ? "btn-warn" : "btn-ghost")
            hold.title = "Freeze the next load of this route in flight"
            hold.append(icon(document, "pause", 12), activeHold ? "✓ Hold" : "Hold")
            hold.addEventListener("click", () => {
              if (activeHold) controls.removeChaosRule?.(activeHold.id)
              else controls.setChaosRule?.({ id: `hold-${src.key}`, target: "loader", match: src.key, hold: true, enabled: true })
            })
            const slow = make("button", "btn-ghost")
            if (activeDelay) { slow.style.borderColor = "var(--accent)"; slow.style.color = "var(--accent)" }
            slow.title = "Add +1500ms synthetic latency to the next load"
            slow.append(icon(document, "clock", 12), activeDelay ? `✓ +${activeDelay.delayMillis}ms` : "+1.5s")
            slow.addEventListener("click", () => {
              if (activeDelay) controls.removeChaosRule?.(activeDelay.id)
              else controls.setChaosRule?.({ id: `delay-${src.key}`, target: "loader", match: src.key, delayMillis: 1500, enabled: true })
            })
            const fail = make("button", activeFail ? "btn-danger" : "btn-ghost")
            fail.title = "Force the next load of this route to fail"
            fail.append(icon(document, "bolt", 12), activeFail ? "✓ Fail" : "Fail")
            fail.addEventListener("click", () => {
              if (activeFail) controls.removeChaosRule?.(activeFail.id)
              else controls.setChaosRule?.({ id: `fail-${src.key}`, target: "loader", match: src.key, fail: "xray-fault", enabled: true })
            })
            foot.append(hold, slow, fail)
          }
          if (src.lastLoadSeq !== undefined) {
            const tt = make("button", "btn-warn")
            tt.style.marginLeft = "auto"
            tt.append(icon(document, "history", 12), `#${src.lastLoadSeq}`)
            tt.addEventListener("click", () => travelTo(src.lastLoadSeq))
            foot.append(tt)
          }
          wrap.append(foot)
          if (activeHold || activeDelay || activeFail) {
            const armed = make("div", "impact-note")
            armed.style.display = "flex"
            armed.style.alignItems = "center"
            armed.style.gap = "8px"
            armed.style.marginBottom = "0"
            armed.append(make("span", undefined, `Chaos armed for "${src.routeId}".`))
            const trigger = make("button", "btn-warn", "Trigger now")
            trigger.style.marginLeft = "auto"
            trigger.addEventListener("click", () => controls.invalidate(src.key))
            armed.append(trigger)
            wrap.append(armed)
          }
        }

        return wrap
      }

      const buildTimelineView = (): HTMLElement => {
        const container = make("div", "main-col")
        if (!isPopout && pickedInfo) container.append(buildElementInspector(pickedInfo, false))

        if (isPopout && !tabConnected && selectedTabId !== undefined) {
          const lost = make("div", "lost-banner")
          const lh = make("div", "lost-head")
          lh.append(icon(document, "plugOff", 15), "App tab went away")
          const atText = tabLastSeen ? new Date(tabLastSeen).toLocaleTimeString() : ""
          lost.append(lh, make("div", "lost-meta", `${entries.length} events kept${atText ? ` · last at ${atText}` : ""}. Waiting to reconnect when the tab says hello.`))
          const la = make("div", "lost-actions")
          const pick = make("button", "btn-ghost")
          pick.append(icon(document, "layers", 13), "Pick another tab")
          pick.addEventListener("click", () => { tabMenuOpen = true; draw() })
          const exp = make("button", "btn-ghost")
          exp.append(icon(document, "download", 13), "Export journal")
          exp.addEventListener("click", () => controls.recording((json) => downloadText("effect-router-recording.json", "application/json", json)))
          la.append(pick, exp)
          lost.append(la)
          container.append(lost)
        }

        if (travelling !== undefined) {
          const banner = make("div", "tt-banner")
          banner.append(icon(document, "history", 15))
          const txt = make("div", "tt-text")
          txt.append(
            make("div", "tt-title", `Showing the screen as it was at #${travelling}`),
            make("div", "tt-sub", "The page is frozen. New events keep arriving."),
          )
          const backLive = make("button", "btn-warn", "Back to live")
          backLive.addEventListener("click", () => travelTo(undefined))
          banner.append(txt, backLive)
          container.append(banner)
        }

        // Spans | Events + Fit navigation | Shared scale control bar (10-popout-trace-v2.png)
        const traceBar = make("div", "trace-bar")
        const viewSeg = make("div", "seg")
        const btnSpans = make("button", timelineView === "spans" ? "on" : undefined, "Spans")
        const btnEvents = make("button", timelineView === "events" ? "on" : undefined, "Events")
        btnSpans.addEventListener("click", () => { timelineView = "spans"; draw() })
        btnEvents.addEventListener("click", () => { timelineView = "events"; draw() })
        viewSeg.append(btnSpans, btnEvents)

        const scaleSeg = make("div", "seg")
        const btnFit = make("button", scaleMode === "fit" ? "on" : undefined, "Fit navigation")
        const btnShared = make("button", scaleMode === "shared" ? "on" : undefined, "Shared scale")
        btnFit.addEventListener("click", () => { scaleMode = "fit"; draw() })
        btnShared.addEventListener("click", () => { scaleMode = "shared"; draw() })
        scaleSeg.append(btnFit, btnShared)

        traceBar.append(viewSeg)
        if (isPopout) {
          traceBar.append(make("span", "trace-hint", "Start and end events of the same thing become one bar. Events shows the raw journal."))
        }
        traceBar.append(scaleSeg)
        container.append(traceBar)

        // Filter bar + color dots
        const filterBar = make("div", "filter-bar")
        const searchBox = make("div", "search-box")
        searchBox.append(icon(document, "search", 13))
        const searchIn = make("input")
        searchIn.placeholder = "Filter by route, key, href..."
        searchIn.value = searchQuery
        searchIn.addEventListener("input", () => {
          searchQuery = searchIn.value
          draw()
        })
        searchBox.append(searchIn)
        const dots = make("div", "dots")
        for (const meta of KIND_META) {
          if (meta.kind === "scope") continue
          const count = entries.filter((e) => e.row.kind === meta.kind).length
          const btn = make("button", `dot-btn${isPopout ? " pill" : ""}${shown.has(meta.kind) ? " on" : ""}`)
          btn.title = `Toggle ${meta.label}`
          const sw = make("span", "swatch")
          sw.style.background = meta.color
          btn.append(sw)
          if (isPopout) btn.append(`${meta.label} ${count}`)
          btn.addEventListener("click", () => {
            if (shown.has(meta.kind)) shown.delete(meta.kind)
            else shown.add(meta.kind)
            draw()
          })
          dots.append(btn)
        }
        filterBar.append(searchBox, dots)
        container.append(filterBar)

        // Gantt column header (only in raw Events mode; Spans mode draws its own per-navigation ruler)
        if (timelineView === "events") {
          const tlHead = make("div", "tl-head")
          const scale = make("div", "tl-scale")
          scale.append(make("span", undefined, "0"), make("span", undefined, "100"), make("span", undefined, "200ms"))
          tlHead.append(make("span", undefined, "#"), make("span", undefined, "EVENT"), scale, make("span"))
          container.append(tlHead)
        }

        const scroll = make("div", "tl-scroll")
        const q = searchQuery.trim().toLowerCase()
        const filtered = entries.filter((e) => {
          if (!shown.has(e.row.kind)) return false
          if (q === "") return true
          return `${e.row.tag} ${e.row.title} ${e.row.detail} ${e.key ?? ""} ${e.route ?? ""}`.toLowerCase().includes(q)
        })

        if (filtered.length === 0) {
          scroll.append(make("div", "empty", "Nothing yet: navigate, submit a form."))
        } else {
          // Group events by navigation/action boundaries, newest group first (01-timeline-live.png)
          interface Group {
            readonly id: string
            readonly verb: string
            readonly href: string
            readonly by?: string | undefined
            readonly startAt: number
            readonly items: Array<Entry>
            outcome: "good" | "bad" | "muted"
            outcomeText: string
            totalMs?: number | undefined
          }
          const groups: Array<Group> = []
          let current: Group | undefined
          for (const entry of filtered) {
            if (entry.groupHeader) {
              current = {
                id: `${entry.seq}-${entry.groupHeader.href}`,
                verb: entry.groupHeader.verb,
                href: entry.groupHeader.href,
                by: entry.groupHeader.by,
                startAt: entry.at,
                items: [],
                outcome: "muted",
                outcomeText: "running",
              }
              groups.push(current)
            }
            if (!current) {
              current = {
                id: "initial",
                verb: "SESSION",
                href: latestSnapshot?.href ?? "/",
                startAt: entry.at,
                items: [],
                outcome: "good",
                outcomeText: "live",
              }
              groups.push(current)
            }
            current.items.push(entry)
            if (entry.row.kind === "navigation" && entry.row.millis !== undefined) {
              current.totalMs = entry.row.millis
              current.outcome = entry.row.tone === "bad" ? "bad" : entry.row.tone === "good" ? "good" : "muted"
              current.outcomeText = entry.row.title.split(" ")[0] ?? "done"
            } else if (entry.row.tone === "bad") {
              current.outcome = "bad"
              current.outcomeText = "failed"
            } else if (entry.row.tone === "good" && current.outcomeText === "running") {
              current.outcome = "good"
              current.outcomeText = "committed"
            }
          }

          // Compute shared max duration across all groups for "Shared scale" mode
          const groupRawList = groups.map((g) => ({
            grp: g,
            raw: g.items.map((i) => i.raw).filter((r): r is RouterEvent => typeof r === "object" && r !== null && "_tag" in r),
          }))
          const collapsedList = groupRawList.map(({ grp, raw }) => ({ grp, raw, trace: collapseSpans(raw) }))
          const sharedMaxMs = collapsedList.reduce((max, { trace }) => Math.max(max, trace.totalMs), 50)

          for (const { grp, raw: groupRaw, trace } of collapsedList.reverse()) {
            const collapsed = collapsedGroups.has(grp.id)
            const gh = make("div", "grp-head")
            const hrefEl = make("span", "grp-href")
            for (const seg of formatHrefSegments(grp.href)) {
              if (seg.isId) hrefEl.append(make("span", "url-chip", seg.text))
              else hrefEl.append(seg.text)
            }
            const displayDuration = trace.totalMs > 0 ? formatMs(trace.totalMs) : fmtDuration(grp.totalMs)
            const isSsrGroup = groupRaw.some((e) => e.origin === "server")
            gh.append(
              icon(document, collapsed ? "chevronRight" : "chevronDown", 13),
              make("span", "grp-verb", grp.verb),
              ...(isSsrGroup ? [make("span", "ev-ssr", "SSR")] : []),
              hrefEl,
              ...(isPopout && grp.by ? [make("span", "grp-by", `by ${grp.by}`)] : []),
              make("span", `grp-pill ${grp.outcome}`, `● ${grp.outcomeText}`),
              make("span", "grp-ms", displayDuration),
            )
            gh.addEventListener("click", () => {
              if (collapsedGroups.has(grp.id)) collapsedGroups.delete(grp.id)
              else collapsedGroups.add(grp.id)
              draw()
            })
            scroll.append(gh)

            if (collapsed) continue

            if (timelineView === "spans") {
              // Critical path summary line (10-popout-trace-v2.png)
              if (trace.criticalPath.length > 0) {
                const crit = make("div", "crit-bar")
                crit.append(icon(document, "bolt", 12), "Commit waited on")
                trace.criticalPath.forEach((step, idx) => {
                  if (idx > 0) crit.append(make("span", "dep-arrow", "→"))
                  const pillKind = step.kind === "action" ? "action" : "load"
                  crit.append(make("span", `crit-pill ${pillKind}`, `${step.label} ${formatMs(step.millis)}`))
                })
                if (trace.bottleneck) {
                  crit.append(make("span", "crit-pct", `· ${trace.bottleneck.label} is ${trace.bottleneck.pct}% of the navigation`))
                }
                scroll.append(crit)
              }

              // Per-navigation rounded ruler (or shared scale)
              const rulerMaxMs = scaleMode === "shared" ? sharedMaxMs : trace.totalMs
              const ticks = computeRulerTicks(rulerMaxMs)
              const rulerRow = make("div", "ruler-row")
              const rulerTrack = make("div", "ruler-track")
              for (const t of ticks) {
                const tickEl = make("span", "ruler-tick", t.label)
                tickEl.style.left = `${t.pct}%`
                rulerTrack.append(tickEl)
              }
              rulerRow.append(make("span", undefined, "SPAN"), rulerTrack)
              scroll.append(rulerRow)

              const commitPct = trace.commitAtMs !== undefined ? Math.min(99, (trace.commitAtMs / Math.max(1, rulerMaxMs)) * 100) : undefined

              for (const span of trace.spans) {
                const matchEntry = grp.items.find((i) => i.journalSeq === span.seq) ?? grp.items[0]
                const isHere = travelling !== undefined && span.seq === travelling
                const isFuture = travelling !== undefined && span.seq > travelling
                const isSel = selectedEntry !== undefined && selectedEntry === matchEntry
                const row = make("div", `span-row${span.isBottleneck ? " bottleneck" : ""}${isHere ? " here" : ""}${isFuture ? " future" : ""}${isSel ? " selected" : ""}`)

                const label = make("div", `span-label${span.indented ? " nested" : ""}`)
                const stripe = make("span", "ev-stripe")
                stripe.style.background = colorOf(span.kind)
                label.append(stripe)
                if (span.origin === "server") label.append(make("span", "ev-ssr", "SSR"))
                label.append(make("span", "span-name", span.label))
                for (const chip of span.chips) {
                  const toneCls = chip.tone ? ` ${chip.tone}` : ""
                  label.append(make("span", `span-chip${toneCls}`, chip.text))
                }

                const track = make("div", "span-track")
                for (const t of ticks) {
                  const gl = make("span", "grid-line")
                  gl.style.left = `${t.pct}%`
                  track.append(gl)
                }
                if (commitPct !== undefined) {
                  const cl = make("span", "commit-line")
                  cl.style.left = `${commitPct}%`
                  track.append(cl)
                }

                if (span.shape === "bar") {
                  const leftPct = Math.min(96, Math.max(0, (span.startMs / Math.max(1, rulerMaxMs)) * 100))
                  const widthPct = Math.min(100 - leftPct, Math.max(2, (span.durationMs / Math.max(1, rulerMaxMs)) * 100))
                  const bar = make("div", `span-bar${span.kind === "optimistic" ? " opt-bar" : ""}`)
                  bar.style.left = `${leftPct}%`
                  bar.style.width = `${widthPct}%`
                  if (span.kind !== "optimistic") bar.style.background = colorOf(span.kind)
                  bar.title = `${span.label}: ${formatMs(span.startMs)} → ${formatMs(span.startMs + span.durationMs)} (${span.barLabel})`

                  // Duration inside the bar when it reaches the right edge; otherwise right after the bar!
                  const fitsOutside = leftPct + widthPct < 78
                  if (!fitsOutside && widthPct >= 14) {
                    bar.textContent = span.barLabel
                    track.append(bar)
                  } else {
                    track.append(bar)
                    const outLbl = make("span", "span-bar-out", span.barLabel)
                    if (fitsOutside) {
                      outLbl.style.left = `calc(${leftPct + widthPct}% + 6px)`
                    } else {
                      outLbl.style.right = `calc(${100 - leftPct}% + 6px)`
                    }
                    track.append(outLbl)
                  }
                } else {
                  const dotPct = Math.min(98, Math.max(0, (span.startMs / Math.max(1, rulerMaxMs)) * 100))
                  const dia = make("span", "span-diamond")
                  dia.style.left = `${dotPct}%`
                  dia.style.background = colorOf(span.kind)
                  dia.title = `${span.label} (${span.barLabel})`
                  track.append(dia)
                  const lbl = make("span", "span-bar-out", span.barLabel)
                  if (dotPct < 75) {
                    lbl.style.left = `calc(${dotPct}% + 9px)`
                  } else {
                    lbl.style.right = `calc(${100 - dotPct}% + 9px)`
                  }
                  track.append(lbl)
                }

                row.append(label, track)
                row.addEventListener("click", () => {
                  if (!matchEntry) return
                  selectedEntry = selectedEntry === matchEntry && !isPopout ? undefined : matchEntry
                  if (isPopout) inspectorTab = "event"
                  showRawJson = false
                  draw()
                })
                scroll.append(row)
                if (!isPopout && isSel && matchEntry) {
                  scroll.append(buildEventDetail(matchEntry, false))
                }
              }
              continue
            }

            // Raw Events view (original journal rows)
            const diag = diagnoseNavigation(groupRaw)
            if (diag.findings.length > 0) {
              const diagBar = make("div", "diag-bar")
              for (const finding of diag.findings) {
                const chip = make("span", `diag-chip ${finding.severity}`, finding.title)
                chip.title = finding.detail
                diagBar.append(chip)
              }
              scroll.append(diagBar)
            }
            const grpEndAt = grp.items.reduce((max, item) => Math.max(max, item.at), grp.startAt)
            const spanMs = Math.max(50, scaleMode === "shared" ? sharedMaxMs : Math.max(grpEndAt - grp.startAt, grp.totalMs ?? 0))
            let commitWallShown = false
            for (const entry of grp.items) {
              const isHere = travelling !== undefined && entry.journalSeq === travelling
              const isFuture = travelling !== undefined && entry.journalSeq !== undefined && entry.journalSeq > travelling
              const isSel = selectedEntry === entry
              const row = make("div", `ev-row${isHere ? " here" : ""}${isFuture ? " future" : ""}${isSel ? " selected" : ""}`)
              const label = make("div", "ev-label")
              const stripe = make("span", "ev-stripe")
              stripe.style.background = colorOf(entry.row.kind)
              label.append(stripe)
              if (entry.row.origin === "server") label.append(make("span", "ev-ssr", "SSR"))
              label.append(make("span", "ev-main", entry.row.title))
              if (entry.row.badge) {
                const toneClass = entry.row.tone === "good" ? " good" : entry.row.tone === "bad" ? " bad" : ""
                label.append(make("span", `tag-pill${toneClass}`, entry.row.badge))
              }
              const subTxt = entry.causedBySeq ? `${entry.row.detail} · after #${entry.causedBySeq}` : entry.row.detail
              label.append(make("span", "ev-sub", subTxt))

              const gantt = make("div", "ev-gantt")
              const endRelMs = Math.max(0, entry.at - grp.startAt)
              if (entry.row.millis !== undefined && entry.row.millis > 0) {
                const startRelMs = Math.max(0, endRelMs - entry.row.millis)
                const leftPct = Math.min(94, Math.max(0, (startRelMs / spanMs) * 100))
                const widthPct = Math.min(100 - leftPct, Math.max(4, (entry.row.millis / spanMs) * 100))
                const bar = make("div", "ev-bar")
                bar.style.left = `${leftPct}%`
                bar.style.width = `${widthPct}%`
                bar.style.background = colorOf(entry.row.kind)
                bar.title = `${Math.round(startRelMs)}ms → ${Math.round(endRelMs)}ms (${entry.row.millis}ms)`
                gantt.append(bar)
              } else {
                const dotPct = Math.min(96, Math.max(0, (endRelMs / spanMs) * 100))
                const dot = make("div", "ev-dot")
                dot.style.left = `${dotPct}%`
                dot.style.background = colorOf(entry.row.kind)
                dot.title = `+${Math.round(endRelMs)}ms`
                gantt.append(dot)
              }

              row.append(
                make("span", "ev-seq", entry.seq),
                label,
                gantt,
                make("span", "ev-dur", fmtDuration(entry.row.millis)),
              )
              row.addEventListener("click", () => {
                selectedEntry = selectedEntry === entry && !isPopout ? undefined : entry
                if (isPopout) inspectorTab = "event"
                showRawJson = false
                draw()
              })
              scroll.append(row)

              // Visual commit boundary separating blocking `when-ready` loads from post-commit resources/skeletons
              if (!commitWallShown && diag.commitSeq !== undefined && entry.journalSeq === diag.commitSeq && diag.postCommitLoadCount > 0) {
                commitWallShown = true
                const wall = make("div", "commit-wall")
                wall.append(
                  make("span", "cw-line"),
                  make("span", undefined, `COMMIT (${diag.commitMillis ?? 0}ms) · POST-COMMIT / SKELETONS BELOW`),
                  make("span", "cw-line"),
                )
                scroll.append(wall)
              }

              // Inline detail in docked mode (01-timeline-live.png)
              if (!isPopout && isSel) {
                scroll.append(buildEventDetail(entry, false))
              }
            }
          }
        }
        container.append(scroll)

        // State diff drawer in docked time-travel mode (02-timeline-time-travel.png)
        if (!isPopout && travelling !== undefined && controls.diffAt) {
          const fromSeq = Math.max(0, travelling - 1)
          const diffs = controls.diffAt(fromSeq, travelling)
          const drawer = make("div", "diff-drawer")
          const dh = make("div", "diff-head")
          dh.append(icon(document, "branch", 13), "State diff", make("span", "diff-range", `#${fromSeq} → #${travelling}`))
          drawer.append(dh)
          if (diffs.length === 0) {
            drawer.append(make("div", "diff-line", "No screen state changes at this step."))
          } else {
            for (const d of diffs) {
              const dl = make("div", "diff-line")
              dl.append(
                make("span", "diff-path", d.path),
                make("span", "diff-val-old", d.before === undefined ? "∅" : JSON.stringify(d.before)),
                make("span", undefined, "→"),
                make("span", "diff-val-new", d.after === undefined ? "∅" : JSON.stringify(d.after)),
              )
              drawer.append(dl)
            }
          }
          container.append(drawer)
        }

        // Bottom colored-tick scrubber (01, 02, 08)
        container.append(buildScrubber())
        return container
      }

      const buildEventDetail = (entry: Entry, wide: boolean): HTMLElement => {
        const box = make("div", wide ? "sec" : "ev-detail")
        if (wide) {
          const head = make("div", "sec-head")
          const stripe = make("span", "ev-stripe")
          stripe.style.background = colorOf(entry.row.kind)
          head.append(stripe, make("span", "cache-key", entry.row.title), make("span", `tag-pill ${entry.row.tone === "bad" ? "bad" : "good"}`, entry.row.tag))
          box.append(head)
        }
        const kv = make("div", "kv-grid")
        const rawObj = (entry.raw && typeof entry.raw === "object" ? entry.raw : {}) as Record<string, unknown>
        const eventTag = typeof rawObj["_tag"] === "string" ? rawObj["_tag"] : entry.row.tag
        const pairs: Array<[string, string]> = [
          ["event", eventTag],
          ...(entry.key ? [["key", entry.key] as [string, string]] : []),
          ...(entry.route ? [["route", entry.route] as [string, string]] : []),
          ...(entry.row.millis !== undefined ? [["took", `${entry.row.millis}ms`] as [string, string]] : []),
          ...(entry.causedBySeq ? [["cause", `after #${entry.causedBySeq}`] as [string, string]] : []),
        ]
        for (const [k, v] of pairs) kv.append(make("span", "kv-k", k), make("span", "kv-v", v))
        box.append(kv)

        // State diff for this event in wide pop-out detail pane
        if (wide && entry.journalSeq !== undefined && controls.diffAt) {
          const diffs = controls.diffAt(Math.max(0, entry.journalSeq - 1), entry.journalSeq)
          if (diffs.length > 0) {
            box.append(make("div", "dep-col-title", `STATE AT #${entry.journalSeq} vs #${Math.max(0, entry.journalSeq - 1)}`))
            for (const d of diffs) {
              const dl = make("div", "diff-line")
              dl.style.padding = "3px 0"
              dl.append(
                make("span", "diff-path", d.path),
                make("span", "diff-val-old", d.before === undefined ? "∅" : JSON.stringify(d.before)),
                make("span", undefined, "→"),
                make("span", "diff-val-new", d.after === undefined ? "∅" : JSON.stringify(d.after)),
              )
              box.append(dl)
            }
          }
        }

        const acts = make("div", "ev-actions")
        acts.style.marginTop = "8px"
        if (entry.journalSeq !== undefined) {
          const tt = make("button", "btn-warn")
          tt.append(icon(document, "history", 13), wide ? `Travel to #${entry.journalSeq}` : "Travel here")
          tt.addEventListener("click", (e) => { e.stopPropagation(); travelTo(entry.journalSeq) })
          acts.append(tt)
        }
        if (entry.key) {
          const inv = make("button", "btn-ghost")
          inv.append(icon(document, "refresh", 13), wide ? "Invalidate key" : "Invalidate")
          inv.addEventListener("click", (e) => { e.stopPropagation(); controls.invalidate(entry.key!) })
          acts.append(inv)
        }
        if (wide && (entry.route || entry.key) && controls.setChaosRule) {
          const targetMatch = entry.route ?? entry.key!
          const holdBtn = make("button", "btn-ghost")
          holdBtn.append(icon(document, "pause", 12), "Hold next load")
          holdBtn.addEventListener("click", () => {
            controls.setChaosRule?.({ id: `hold-${Date.now()}`, target: "loader", match: targetMatch, hold: true, enabled: true })
          })
          const failBtn = make("button", "btn-ghost")
          failBtn.append(icon(document, "bolt", 12), "Fail next load")
          failBtn.addEventListener("click", () => {
            controls.setChaosRule?.({ id: `fail-${Date.now()}`, target: "loader", match: targetMatch, fail: "injected from inspector", enabled: true })
          })
          acts.append(holdBtn, failBtn)
        }
        if (!wide) {
          const jsonBtn = make("button", "btn-ghost")
          jsonBtn.append(icon(document, "code", 13), "JSON")
          jsonBtn.addEventListener("click", (e) => { e.stopPropagation(); showRawJson = !showRawJson; draw() })
          acts.append(jsonBtn)
        } else if (controls.vitestTest) {
          const vit = make("button", "btn-ghost")
          vit.style.width = "100%"
          vit.style.justifyContent = "center"
          vit.append(icon(document, "lab", 13), "Copy as Vitest test")
          vit.addEventListener("click", () => controls.vitestTest?.((code) => downloadText("effect-router-replay.test.ts", "text/plain", code)))
          acts.append(vit)
        }
        box.append(acts)

        if (wide || showRawJson) {
          box.append(renderJson(document, entry.raw, wide ? "Event Payload" : "JSON"))
        }
        return box
      }

      const buildScrubber = (): HTMLElement => {
        const scrub = make("div", "scrubber")
        const top = make("div", "scrub-top")
        const firstBtn = make("button", "icon-btn")
        firstBtn.title = "First event"
        firstBtn.append(icon(document, "stepFirst", 12))
        firstBtn.addEventListener("click", () => {
          const first = entries.find((e) => e.journalSeq !== undefined)?.journalSeq
          if (first !== undefined) travelTo(first)
        })
        const prevBtn = make("button", "icon-btn")
        prevBtn.title = "Previous event (←)"
        prevBtn.append(icon(document, "back", 12))
        prevBtn.addEventListener("click", () => stepTravel(-1))
        const nextBtn = make("button", "icon-btn")
        nextBtn.title = "Next event (→)"
        nextBtn.append(icon(document, "forward", 12))
        nextBtn.addEventListener("click", () => stepTravel(1))
        const lastBtn = make("button", "icon-btn")
        lastBtn.title = "Back to live (Esc)"
        lastBtn.append(icon(document, "stepLast", 12))
        lastBtn.addEventListener("click", () => travelTo(undefined))

        const curSeq = travelling ?? lastJournalSeq
        const info = make("span", "scrub-info", `#${curSeq} of ${lastJournalSeq}`)
        const pill = make("button", `live-pill${travelling !== undefined ? " past" : ""}`, travelling !== undefined ? "● PAST" : "● LIVE")
        pill.addEventListener("click", () => travelTo(undefined))

        top.append(firstBtn, prevBtn, nextBtn, lastBtn, info)
        if (isPopout) top.append(make("span", "scrub-hints", "←/→ step · Esc back to live"))
        top.append(pill)
        scrub.append(top)

        const strip = make("div", "tick-strip")
        const seqEntries = entries.filter((e) => e.journalSeq !== undefined).slice(-120)
        for (const e of seqEntries) {
          const tick = make("span", `tick${e.boundary ? " boundary" : ""}${travelling === e.journalSeq ? " active" : ""}`)
          tick.style.background = e.boundary ? "var(--accent)" : colorOf(e.row.kind)
          tick.title = `#${e.journalSeq} ${e.row.tag} ${e.row.title}`
          tick.addEventListener("click", () => travelTo(e.journalSeq))
          strip.append(tick)
        }
        scrub.append(strip)
        return scrub
      }

      function draw() {
        paintLauncher()
        if (!isPopout) {
          sheet.classList.toggle("open", open && !claimedByPopout)
          launcher.style.display = open && !claimedByPopout ? "none" : ""
          if (!open || claimedByPopout) return
        }

        const cacheCount = latestSnapshot?.cache.length ?? 0
        const heldCount = latestSnapshot?.held.length ?? 0
        const ruleCount = latestSnapshot?.rules.length ?? 0
        const labCount = heldCount + ruleCount
        const routeCount = latestSnapshot?.levels.length ?? 0

        if (!isPopout) {
          const drag = make("div", "drag-handle")
          const head = buildDockedHeader()
          const tabs = make("nav", "tabs")
          const tabDefs: ReadonlyArray<readonly [TabId, string, number, boolean]> = [
            ["timeline", "Timeline", entries.length, false],
            ["cache", "Cache", cacheCount, false],
            ["lab", "Lab", labCount, heldCount > 0],
            ["routes", "Routes", routeCount, false],
          ]
          for (const [id, label, count, warn] of tabDefs) {
            const btn = make("button", `tab${id === activeTab ? " on" : ""}`)
            btn.append(label, make("span", `cnt${warn ? " warn" : ""}`, String(count)))
            btn.addEventListener("click", () => {
              activeTab = id
              if (id !== "timeline") controls.refreshSnapshot?.()
              draw()
            })
            tabs.append(btn)
          }

          const main = activeTab === "timeline"
            ? buildTimelineView()
            : (() => {
              const sc = make("div", "tl-scroll")
              if (activeTab === "cache") {
                sc.append(renderCacheTab(document, make, latestSnapshot, impactedKeys, expandedCacheKeys, (k) => {
                  if (expandedCacheKeys.has(k)) expandedCacheKeys.delete(k)
                  else expandedCacheKeys.add(k)
                  draw()
                }, tabActions))
              } else if (activeTab === "lab") {
                sc.append(renderLabTab(document, make, latestSnapshot, tabActions))
              } else {
                sc.append(renderRoutesTab(document, make, latestSnapshot, rawEvents))
              }
              return sc
            })()

          sheet.replaceChildren(drag, head, tabs, main)
        } else {
          // Pop-out 3-column layout (08-popout-timeline.png)
          const bar = buildPopoutBar()
          const ws = make("div", "workspace")
          const rail = make("nav", "rail")
          const railDefs: ReadonlyArray<readonly [TabId, string, IconName, number]> = [
            ["timeline", "Timeline", "timeline", 0],
            ["cache", "Cache", "database", 0],
            ["lab", "Lab", "lab", heldCount],
            ["routes", "Routes", "branch", 0],
            ["agent", "Agent", "terminal", 0],
          ]
          for (const [id, label, ico, badge] of railDefs) {
            const btn = make("button", `rail-btn${id === activeTab ? " on" : ""}`)
            btn.append(icon(document, ico, 16), make("span", undefined, label))
            if (badge > 0) btn.append(make("span", "rail-badge", String(badge)))
            btn.addEventListener("click", () => {
              activeTab = id
              if (id !== "timeline") controls.refreshSnapshot?.()
              draw()
            })
            rail.append(btn)
          }

          const main = activeTab === "timeline"
            ? buildTimelineView()
            : (() => {
              const col = make("div", "main-col")
              const sc = make("div", "tl-scroll")
              if (activeTab === "cache") {
                sc.append(renderCacheTab(document, make, latestSnapshot, impactedKeys, expandedCacheKeys, (k) => {
                  if (expandedCacheKeys.has(k)) expandedCacheKeys.delete(k)
                  else expandedCacheKeys.add(k)
                  draw()
                }, tabActions))
              } else if (activeTab === "lab") {
                sc.append(renderLabTab(document, make, latestSnapshot, tabActions))
              } else if (activeTab === "routes") {
                sc.append(renderRoutesTab(document, make, latestSnapshot, rawEvents))
              } else {
                sc.append(renderAgentTab(document, make, document.location?.origin || "http://localhost:5174", tabActions))
              }
              col.append(sc)
              return col
            })()

          ws.append(rail, main)
          if (activeTab === "timeline") {
            const detail = make("aside", "detail-col")
            const target = selectedEntry ?? entries.at(-1)
            if (pickedInfo) {
              const tabs = make("div", "insp-tabs")
              const elTab = make("button", `insp-tab${inspectorTab === "element" ? " on" : ""}`)
              elTab.append(icon(document, "target", 13), "Element")
              elTab.addEventListener("click", () => { inspectorTab = "element"; draw() })
              const evLabel = target?.journalSeq !== undefined ? `Event #${target.journalSeq}` : "Event"
              const evTab = make("button", `insp-tab${inspectorTab === "event" ? " on" : ""}`)
              evTab.append(icon(document, "code", 13), evLabel)
              evTab.addEventListener("click", () => { inspectorTab = "event"; draw() })
              const closeEl = make("button", "icon-btn")
              closeEl.style.marginLeft = "auto"
              closeEl.title = "Close Element inspector"
              closeEl.append(icon(document, "close", 13))
              closeEl.addEventListener("click", () => {
                pickedInfo = null
                inspectorTab = "event"
                selectedAncestorId = undefined
                draw()
              })
              tabs.append(elTab, evTab, closeEl)
              detail.append(tabs)
              if (inspectorTab === "element") {
                detail.append(buildElementInspector(pickedInfo, true))
              } else if (target) {
                detail.append(buildEventDetail(target, true))
              } else {
                detail.append(make("div", "empty", "Select an event to inspect timing, state diff, and data."))
              }
            } else if (target) {
              detail.append(buildEventDetail(target, true))
            } else {
              detail.append(make("div", "empty", "Select an event to inspect timing, state diff, and data."))
            }
            ws.append(detail)
          }
          sheet.replaceChildren(bar, ws)
        }
      }

      const later = () => {
        if (scheduled) return
        scheduled = true
        const view = document.defaultView
        const run = () => {
          scheduled = false
          draw()
        }
        if (view) view.requestAnimationFrame(run)
        else run()
      }

      const pushEntry = (entry: Entry) => {
        if (paused) return
        entries.push(entry)
        if (entries.length > size) entries.splice(0, entries.length - size)
        later()
      }

      const ingestEvent = (event: RouterEvent) => {
        origin ??= event.at
        lastAt = event.at
        rawEvents.push(event)
        if (rawEvents.length > size) rawEvents.splice(0, rawEvents.length - size)
        if (event.seq > lastJournalSeq) lastJournalSeq = event.seq
        if (event._tag === "NavigationStarted") navigations.set(event.navigation, event.at)
        if (event._tag === "ActionRun" && event.status === "pending") actionStarts.set(event.run, event.at)
        const row = rowOf(event, {
          navigation: (id) => navigations.get(id),
          action: (run) => actionStarts.get(run),
        })
        if (row.tone === "bad") failures++
        const key = event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "OptimisticUpdated" || event._tag === "LateEntrySettled"
          ? event.key
          : undefined
        const route = event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "ActionRun" || event._tag === "GuardEvaluated" || event._tag === "ScopeChanged" || event._tag === "ModuleLoaded"
          ? event.route
          : undefined
        const groupHeader = event._tag === "NavigationStarted"
          ? { verb: event.kind === "traverse" ? "TRAVERSE" : event.by === "initial" ? "INITIAL" : event.by === "redirect" ? "REDIRECT" : "PUSH", href: event.href, by: event.by, navId: event.navigation }
          : event._tag === "ActionRun" && event.status === "pending"
          ? { verb: "SUBMIT", href: event.href, by: "user" }
          : undefined
        pushEntry({
          seq: String(event.seq),
          at: event.at,
          row,
          raw: event,
          boundary: groupHeader !== undefined,
          key,
          route,
          journalSeq: event.seq > 0 ? event.seq : undefined,
          groupHeader,
        })
      }

      const outline = (elements: ReadonlyArray<Element>) => {
        for (const element of elements) {
          const box = element.getBoundingClientRect()
          if (box.width === 0 && box.height === 0) continue
          const mark = make("div", "flash")
          Object.assign(mark.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
          root.append(mark)
          document.defaultView?.setTimeout(() => { mark.style.opacity = "0" }, 150)
          document.defaultView?.setTimeout(() => mark.remove(), 800)
        }
      }

      document.body.append(host)
      draw()

      const panel: Panel = {
        event: ingestEvent,
        changed: (elements) => {
          const present = elements.filter((element) => element.isConnected)
          if (present.length === 0) return
          if (flash && !paused && !claimedByPopout) outline(present)
          pushEntry({
            seq: "·",
            at: lastAt,
            row: { kind: "dom", tag: "dom", title: `dom`, detail: summary(present), tone: "neutral" },
            raw: present.map((element) => element.outerHTML.slice(0, 160)),
            boundary: false,
            causedBySeq: lastJournalSeq,
          })
        },
        snapshot: (snap) => {
          latestSnapshot = snap
          later()
        },
        impacted: (keys) => {
          impactedKeys = new Set(keys)
          later()
        },
        replaceEvents: (events) => {
          entries.length = 0
          rawEvents.length = 0
          failures = 0
          lastJournalSeq = 0
          origin = undefined
          selectedEntry = undefined
          for (const e of events) ingestEvent(e)
          later()
        },
        setClaimed: (claimed) => {
          claimedByPopout = claimed
          later()
        },
        setTabs: (tabs, selected, connected, lastSeen) => {
          knownTabs = tabs
          selectedTabId = selected
          tabConnected = connected
          tabLastSeen = lastSeen
          later()
        },
        refreshDiff: () => {
          later()
        },
        setPicking: (active) => {
          picking = active
          later()
        },
        setPicked: (info) => {
          const prevSel = selectedAncestorId
          pickedInfo = info
          picking = false
          if (info !== null) {
            activeTab = "timeline"
            inspectorTab = "element"
            const ancs = info.ancestors ?? []
            // Preserve the user's selected ancestor across live edits; default to innermost on new picks
            selectedAncestorId = ancs.some((a) => a.id === prevSel) ? prevSel : ancs.at(-1)?.id
          } else {
            inspectorTab = "event"
            selectedAncestorId = undefined
          }
          later()
        },
      }
      return { panel, host, onKeyDown }
    }),
    ({ host, onKeyDown }) =>
      Effect.sync(() => {
        document.removeEventListener("keydown", onKeyDown)
        host.remove()
      }),
  ).pipe(Effect.map(({ panel }) => panel))
