import { Effect } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import type { ChaosRule } from "../core/inspector/Chaos"
import type { RouterInspectionSnapshot, StateDiffEntry } from "../core/inspector/Inspector"
import { rowOf } from "./Rows"
import type { Kind, Row } from "./Rows"
import { css } from "./Styles"
import { renderCacheTab, renderChaosTab, renderRoutesTab } from "./Tabs"

/**
 * The panel the devtools draw over the page: a launcher, and a sheet with the journal's
 * timeline, cache dependency graph, optimistic & chaos lab, and routes/scopes/hydration.
 * In a shadow root of its own, outside the router's root: the page's styles never reach
 * it, and what it draws is never a change of the page's.
 */
export interface Panel {
  readonly event: (event: RouterEvent) => void
  /** Elements of the page that changed together: a row, and an outline over each. */
  readonly changed: (elements: ReadonlyArray<Element>) => void
  /** Updates the live inspection snapshot (cache graph, optimistic overlays, scopes, chaos). */
  readonly snapshot: (snapshot: RouterInspectionSnapshot) => void
  /** Highlights cache keys that would expire in cascade from a simulation. */
  readonly impacted: (keys: ReadonlyArray<string>) => void
}

export interface PanelOptions {
  /** How many rows it keeps (500 by default). */
  readonly size?: number | undefined
  /** Whether it starts open. */
  readonly open?: boolean | undefined
}

/** What the panel can ask of the router it shows: none until a router hands its handle. */
export interface Controls {
  readonly invalidate: (key: string) => void
  readonly simulateInvalidate?: ((key: string) => void) | undefined
  readonly reload: () => void
  /** Shows the screen as it was at an event, until `resume`. */
  readonly travel: (seq: number) => void
  readonly resume: () => void
  /** Diffs router state between two journal sequence numbers. */
  readonly diffAt?: ((fromSeq: number, toSeq: number) => ReadonlyArray<StateDiffEntry>) | undefined
  /** The session so far, as a recording's JSON (what a test plays again), handed to `use`. */
  readonly recording: (use: (json: string) => void) => void
  /** The session so far, as a deterministic Vitest regression test, handed to `use`. */
  readonly vitestTest?: ((use: (code: string) => void) => void) | undefined
  /** Refreshes the live inspection snapshot from the router. */
  readonly refreshSnapshot?: (() => void) | undefined
  readonly setChaosRule?: ((rule: ChaosRule) => void) | undefined
  readonly removeChaosRule?: ((id: string) => void) | undefined
  readonly clearChaosRules?: (() => void) | undefined
  readonly releaseHeld?: ((id: string) => void) | undefined
  readonly releaseAllHeld?: (() => void) | undefined
}

type TabId = "timeline" | "cache" | "chaos" | "routes"

interface Entry {
  readonly seq: string
  readonly at: number
  readonly row: Row
  readonly raw: unknown
  readonly boundary: boolean
  /** The cache key it is about, if it is about one: what the panel can make old. */
  readonly key?: string | undefined
  /** The journal's number, for a router's event: where time travel can go. */
  readonly journalSeq?: number | undefined
  /** For a DOM mutation entry, the last journal event that preceded it. */
  readonly causedBySeq?: number | undefined
}

const kinds: ReadonlyArray<readonly [Kind, string]> = [
  ["navigation", "nav"],
  ["load", "loads"],
  ["action", "actions"],
  ["cache", "cache"],
  ["guard", "guards"],
  ["optimistic", "opt"],
  ["hydration", "ssr"],
  ["scope", "scopes"],
  ["dom", "dom"],
]

/** What the elements that changed are, in a few words: `li×3, h1`. */
const summary = (elements: ReadonlyArray<Element>) => {
  const counts = new Map<string, number>()
  for (const element of elements) {
    const name = element.tagName.toLowerCase() + (element.id ? `#${element.id}` : "")
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts, ([name, count]) => count > 1 ? `${name}×${count}` : name).join(", ")
}

export const mount = (document: Document, controls: Controls, options: PanelOptions = {}): Effect.Effect<Panel, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const size = Math.max(1, options.size ?? 500)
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
      const sheet = make("section", "sheet")
      const header = make("header")
      const tabBar = make("nav", "tabs")
      const scrubberBar = make("div", "scrubber")
      const diffBox = make("div", "diff-box")
      const toolbar = make("div", "toolbar")
      const body = make("div", "body")
      const list = make("ol")
      shadow.append(style, root)
      root.append(launcher, sheet)
      sheet.append(header, tabBar, scrubberBar, diffBox, toolbar, body)

      const entries: Array<Entry> = []
      const rawEvents: Array<RouterEvent> = []
      const shown = new Set<Kind>(kinds.map(([kind]) => kind))
      const expanded = new Set<Entry>()
      const navigations = new Map<number, number>()
      let open = options.open === true
      let activeTab: TabId = "timeline"
      let paused = false
      let flash = true
      let failures = 0
      let origin: number | undefined
      let lastAt = 0
      let lastJournalSeq = 0
      let scheduled = false
      let travelling: number | undefined
      let latestSnapshot: RouterInspectionSnapshot | null = null
      let impactedKeys = new Set<string>()
      let pendingAppend: Array<Entry> = []
      let dirtyFull = true
      const status = make("span", "status")

      const chip = (label: string, on: () => boolean, toggle: () => void) => {
        const button = make("button", "chip", label)
        const paint = () => button.classList.toggle("on", on())
        button.addEventListener("click", () => {
          toggle()
          paint()
          dirtyFull = true
          draw()
        })
        paint()
        return button
      }

      /** Saves text as a file, and copies it where the browser lets it. */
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

      header.append(
        make("strong", undefined, "effect-router"),
        status,
        chip("reload", () => false, () => controls.reload()),
        ...(controls.vitestTest
          ? [chip("vitest", () => false, () => controls.vitestTest?.((code) => downloadText("effect-router-replay.test.ts", "text/plain", code)))]
          : []),
        chip("export", () => false, () => controls.recording((json) => downloadText("effect-router-recording.json", "application/json", json))),
        chip("flash", () => flash, () => { flash = !flash }),
        chip("pause", () => paused, () => { paused = !paused }),
        chip("clear", () => false, () => {
          entries.length = 0
          rawEvents.length = 0
          expanded.clear()
          failures = 0
          lastJournalSeq = 0
          travelling = undefined
          controls.resume()
        }),
        chip("close", () => false, () => { open = false }),
      )

      const tabDefs: ReadonlyArray<readonly [TabId, string]> = [
        ["timeline", "Timeline"],
        ["cache", "Cache"],
        ["chaos", "Chaos & Opt"],
        ["routes", "Routes & SSR"],
      ]
      const tabButtons = new Map<TabId, HTMLButtonElement>()
      for (const [id, label] of tabDefs) {
        const btn = make("button", `tab${id === activeTab ? " on" : ""}`, label)
        btn.addEventListener("click", () => {
          activeTab = id
          for (const [tid, el] of tabButtons) el.classList.toggle("on", tid === activeTab)
          if (activeTab !== "timeline") controls.refreshSnapshot?.()
          dirtyFull = true
          draw()
        })
        tabButtons.set(id, btn)
        tabBar.append(btn)
      }

      for (const [kind, label] of kinds) {
        toolbar.append(chip(label, () => shown.has(kind), () => {
          if (shown.has(kind)) shown.delete(kind)
          else shown.add(kind)
        }))
      }

      const scrubberLabel = make("span", "label", "live")
      const scrubberRange = make("input")
      scrubberRange.type = "range"
      scrubberRange.min = "0"
      scrubberRange.max = "0"
      scrubberRange.value = "0"
      const scrubberLive = make("button", "chip", "live")
      scrubberLive.addEventListener("click", () => travelTo(undefined))
      scrubberRange.addEventListener("input", () => {
        const seq = Number(scrubberRange.value)
        if (seq > 0) travelTo(seq)
      })
      scrubberBar.append(make("span", "label", "time-travel"), scrubberRange, scrubberLabel, scrubberLive)

      launcher.addEventListener("click", () => {
        open = !open
        failures = 0
        if (open) controls.refreshSnapshot?.()
        dirtyFull = true
        draw()
      })

      const travelTo = (seq: number | undefined) => {
        travelling = seq
        if (seq === undefined) controls.resume()
        else controls.travel(seq)
        dirtyFull = true
        draw()
      }

      const paintLauncher = () => {
        launcher.replaceChildren(make("span", "dot"), make("span", undefined, `router · ${entries.length}`))
        if (failures > 0) launcher.append(make("span", "bad", `✕ ${failures}`))
        const heldCount = latestSnapshot?.held.length ?? 0
        if (heldCount > 0) launcher.append(make("span", "held", `⏸ ${heldCount}`))
        if (travelling !== undefined) launcher.append(make("span", "past", `paused at #${travelling}`))
        status.replaceChildren(...(travelling === undefined ? [] : [
          make("span", "past", `paused at #${travelling}`),
          (() => {
            const resume = make("button", "chip on", "resume")
            resume.addEventListener("click", () => travelTo(undefined))
            return resume
          })(),
        ]))
      }

      const paintScrubber = () => {
        const maxSeq = lastJournalSeq
        scrubberBar.style.display = maxSeq > 0 ? "flex" : "none"
        scrubberRange.max = String(maxSeq)
        scrubberRange.value = String(travelling ?? maxSeq)
        scrubberLabel.textContent = travelling === undefined ? `#${maxSeq} (live)` : `#${travelling} / #${maxSeq}`
        scrubberLive.classList.toggle("on", travelling === undefined)

        if (travelling !== undefined && controls.diffAt) {
          const diffs = controls.diffAt(Math.max(0, travelling - 1), travelling)
          diffBox.style.display = "block"
          if (diffs.length === 0) {
            diffBox.replaceChildren(make("div", "meta", `State diff #${Math.max(0, travelling - 1)} → #${travelling}: no screen state changes`))
          } else {
            diffBox.replaceChildren(
              make("div", "meta", `State diff #${Math.max(0, travelling - 1)} → #${travelling}:`),
              ...diffs.map((d) => {
                const row = make("div", "diff-row")
                row.append(
                  make("span", "diff-path", d.path),
                  make("span", "diff-before", d.before === undefined ? "∅" : JSON.stringify(d.before)),
                  make("span", undefined, "→"),
                  make("span", "diff-after", d.after === undefined ? "∅" : JSON.stringify(d.after)),
                )
                return row
              }),
            )
          }
        } else {
          diffBox.style.display = "none"
        }
      }

      const item = (entry: Entry) => {
        const li = make("li", `${entry.row.kind} ${entry.row.tone}${entry.boundary ? " boundary" : ""}${entry.journalSeq !== undefined && entry.journalSeq === travelling ? " here" : ""}`)
        const line = make("div", "line")
        line.append(
          make("span", "seq", entry.seq),
          make("span", "at", `+${Math.round(entry.at - (origin ?? entry.at))}`),
          make("span", "tag", entry.row.tag),
          ...(entry.row.origin === "server" ? [make("span", "origin", "SSR")] : []),
          make("span", "title", entry.row.title),
        )
        const detailText = entry.causedBySeq !== undefined && entry.causedBySeq > 0
          ? `${entry.row.detail} · after #${entry.causedBySeq}`
          : entry.row.detail
        li.append(line, make("div", "detail", detailText))
        if (entry.row.millis !== undefined && entry.row.millis > 0) {
          const barWrap = make("div", "bar-wrap")
          const bar = make("div", "bar")
          const pct = Math.min(100, Math.max(4, Math.round((entry.row.millis / 500) * 100)))
          bar.style.width = `${pct}%`
          barWrap.append(bar)
          li.append(barWrap)
        }
        if (expanded.has(entry)) {
          const seq = entry.journalSeq
          if (seq !== undefined) {
            const travel = make("button", `chip${travelling === seq ? " on" : ""}`, "time travel")
            travel.addEventListener("click", (event) => {
              event.stopPropagation()
              travelTo(seq)
            })
            li.append(travel)
          }
          const key = entry.key
          if (key !== undefined) {
            const invalidate = make("button", "chip", "invalidate")
            invalidate.addEventListener("click", (event) => {
              event.stopPropagation()
              controls.invalidate(key)
            })
            li.append(invalidate)
          }
          li.append(make("pre", undefined, JSON.stringify(entry.raw, null, 2)))
        }
        li.addEventListener("click", () => {
          if (expanded.has(entry)) expanded.delete(entry)
          else expanded.add(entry)
          dirtyFull = true
          draw()
        })
        return li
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
      }

      function draw() {
        paintLauncher()
        sheet.classList.toggle("open", open)
        launcher.style.display = open ? "none" : ""
        if (!open) return
        paintScrubber()
        toolbar.style.display = activeTab === "timeline" ? "flex" : "none"

        if (activeTab === "timeline") {
          if (list.parentElement !== body) {
            body.replaceChildren(list)
            dirtyFull = true
          }
          if (dirtyFull) {
            pendingAppend = []
            dirtyFull = false
            const visible = entries.filter((entry) => shown.has(entry.row.kind)).reverse()
            list.replaceChildren(...(visible.length === 0 ? [make("li", "empty", "Nothing yet: navigate, submit a form.")] : visible.map(item)))
          } else if (pendingAppend.length > 0) {
            const batch = pendingAppend
            pendingAppend = []
            const emptyNode = list.querySelector("li.empty")
            if (emptyNode) emptyNode.remove()
            for (const entry of batch) {
              if (!shown.has(entry.row.kind)) continue
              list.prepend(item(entry))
            }
            while (list.children.length > size) list.lastElementChild?.remove()
          }
        } else {
          pendingAppend = []
          dirtyFull = false
          if (activeTab === "cache") {
            body.replaceChildren(renderCacheTab(make, latestSnapshot, impactedKeys, tabActions))
          } else if (activeTab === "chaos") {
            body.replaceChildren(renderChaosTab(make, latestSnapshot, tabActions))
          } else {
            body.replaceChildren(renderRoutesTab(make, latestSnapshot, rawEvents))
          }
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
      const push = (entry: Entry) => {
        if (paused) return
        entries.push(entry)
        if (entries.length > size) entries.splice(0, entries.length - size)
        pendingAppend.push(entry)
        later()
      }

      const outline = (elements: ReadonlyArray<Element>) => {
        for (const element of elements) {
          const box = element.getBoundingClientRect()
          if (box.width === 0 && box.height === 0) continue
          const mark = make("div", "flash")
          Object.assign(mark.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
          root.append(mark)
          document.defaultView?.setTimeout(() => {
            mark.style.opacity = "0"
          }, 150)
          document.defaultView?.setTimeout(() => mark.remove(), 800)
        }
      }

      document.body.append(host)
      draw()
      const panel: Panel = {
        event: (event) => {
          origin ??= event.at
          lastAt = event.at
          rawEvents.push(event)
          if (rawEvents.length > size) rawEvents.splice(0, rawEvents.length - size)
          if (event.seq > lastJournalSeq) lastJournalSeq = event.seq
          if (event._tag === "NavigationStarted") navigations.set(event.navigation, event.at)
          const row = rowOf(event, { navigation: (id) => navigations.get(id) })
          if (row.tone === "bad") failures++
          const key = event._tag === "LoaderStarted" || event._tag === "LoaderEnded" || event._tag === "CacheHit" || event._tag === "OptimisticUpdated"
            ? event.key
            : undefined
          push({ seq: String(event.seq), at: event.at, row, raw: event, boundary: event._tag === "NavigationStarted", key, journalSeq: event.seq > 0 ? event.seq : undefined })
        },
        changed: (elements) => {
          // Only what is in the page still: an element added and removed in one batch is not.
          const present = elements.filter((element) => element.isConnected)
          if (present.length === 0) return
          if (flash && !paused) outline(present)
          push({
            seq: "·",
            at: lastAt,
            row: { kind: "dom", tag: "dom", title: `${present.length} element${present.length === 1 ? "" : "s"} changed`, detail: summary(present), tone: "neutral" },
            raw: present.map((element) => element.outerHTML.slice(0, 160)),
            boundary: false,
            causedBySeq: lastJournalSeq,
          })
        },
        snapshot: (snap) => {
          latestSnapshot = snap
          if (activeTab !== "timeline") dirtyFull = true
          later()
        },
        impacted: (keys) => {
          impactedKeys = new Set(keys)
          if (activeTab === "cache") dirtyFull = true
          later()
        },
      }
      return { panel, host }
    }),
    ({ host }) => Effect.sync(() => host.remove()),
  ).pipe(Effect.map(({ panel }) => panel))
