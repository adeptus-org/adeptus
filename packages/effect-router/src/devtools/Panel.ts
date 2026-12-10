import { Effect } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import { rowOf } from "./Rows"
import type { Kind, Row } from "./Rows"
import { css } from "./Styles"

/**
 * The panel the devtools draw over the page: a launcher, and a sheet with the journal's
 * timeline, newest first. In a shadow root of its own, outside the router's root: the
 * page's styles never reach it, and what it draws is never a change of the page's.
 */
export interface Panel {
  readonly event: (event: RouterEvent) => void
  /** Elements of the page that changed together: a row, and an outline over each. */
  readonly changed: (elements: ReadonlyArray<Element>) => void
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
  readonly reload: () => void
  /** Shows the screen as it was at an event, until `resume`. */
  readonly travel: (seq: number) => void
  readonly resume: () => void
  /** The session so far, as a recording's JSON (what a test plays again), handed to `use`. */
  readonly recording: (use: (json: string) => void) => void
}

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
}

const kinds: ReadonlyArray<readonly [Kind, string]> = [
  ["navigation", "nav"], ["load", "loads"], ["action", "actions"], ["cache", "cache"], ["dom", "dom"],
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
      const list = make("ol")
      shadow.append(style, root)
      root.append(launcher, sheet)
      sheet.append(header, list)

      const entries: Array<Entry> = []
      const shown = new Set<Kind>(kinds.map(([kind]) => kind))
      const expanded = new Set<Entry>()
      const navigations = new Map<number, number>()
      let open = options.open === true
      let paused = false
      let flash = true
      let failures = 0
      let origin: number | undefined
      let lastAt = 0
      let scheduled = false
      let travelling: number | undefined
      const status = make("span", "status")

      const chip = (label: string, on: () => boolean, toggle: () => void) => {
        const button = make("button", "chip", label)
        const paint = () => button.classList.toggle("on", on())
        button.addEventListener("click", () => {
          toggle()
          paint()
          draw()
        })
        paint()
        return button
      }
      header.append(
        make("strong", undefined, "effect-router"),
        ...kinds.map(([kind, label]) =>
          chip(label, () => shown.has(kind), () => shown.has(kind) ? shown.delete(kind) : shown.add(kind))),
        status,
        chip("reload", () => false, () => controls.reload()),
        chip("export", () => false, () => controls.recording(download)),
        chip("flash", () => flash, () => {
          flash = !flash
        }),
        chip("pause", () => paused, () => {
          paused = !paused
        }),
        chip("clear", () => false, () => {
          entries.length = 0
          expanded.clear()
          failures = 0
        }),
        chip("close", () => false, () => {
          open = false
        }),
      )
      launcher.addEventListener("click", () => {
        open = !open
        failures = 0
        draw()
      })

      /** Saves the recording as a file, and copies it where the browser lets it. */
      const download = (json: string) => {
        const view = document.defaultView
        const link = make("a")
        link.download = "effect-router-recording.json"
        link.href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`
        root.append(link)
        link.click()
        link.remove()
        void view?.navigator.clipboard?.writeText(json).catch(() => undefined)
      }
      const travelTo = (seq: number | undefined) => {
        travelling = seq
        if (seq === undefined) controls.resume()
        else controls.travel(seq)
        draw()
      }

      const paintLauncher = () => {
        launcher.replaceChildren(make("span", "dot"), make("span", undefined, `router · ${entries.length}`))
        if (failures > 0) launcher.append(make("span", "bad", `✕ ${failures}`))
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

      const item = (entry: Entry) => {
        const li = make("li", `${entry.row.kind} ${entry.row.tone}${entry.boundary ? " boundary" : ""}${entry.journalSeq !== undefined && entry.journalSeq === travelling ? " here" : ""}`)
        const line = make("div", "line")
        line.append(
          make("span", "seq", entry.seq),
          make("span", "at", `+${Math.round(entry.at - (origin ?? entry.at))}`),
          make("span", "tag", entry.row.tag),
          make("span", "title", entry.row.title),
        )
        li.append(line, make("div", "detail", entry.row.detail))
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
          draw()
        })
        return li
      }

      function draw() {
        paintLauncher()
        sheet.classList.toggle("open", open)
        launcher.style.display = open ? "none" : ""
        if (!open) return
        const visible = entries.filter((entry) => shown.has(entry.row.kind)).reverse()
        list.replaceChildren(...(visible.length === 0 ? [make("li", "empty", "Nothing yet: navigate, submit a form.")] : visible.map(item)))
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
          if (event._tag === "NavigationStarted") navigations.set(event.navigation, event.at)
          const row = rowOf(event, { navigation: (id) => navigations.get(id) })
          if (row.tone === "bad") failures++
          const key = event._tag === "LoaderStarted" || event._tag === "LoaderEnded" ? event.key : undefined
          push({ seq: String(event.seq), at: event.at, row, raw: event, boundary: event._tag === "NavigationStarted", key, journalSeq: event.seq })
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
          })
        },
      }
      return { panel, host }
    }),
    ({ host }) => Effect.sync(() => host.remove()),
  ).pipe(Effect.map(({ panel }) => panel))
