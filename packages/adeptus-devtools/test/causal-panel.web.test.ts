// @vitest-environment happy-dom
import { Array as Arr, Effect, Option } from "effect"

import type { Journal } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { describe, expect, it, vi } from "vitest"
import * as Panel from "../src/Panel"
import * as Controls from "../src/Controls"

const check = (test: () => void) => Effect.promise(() => vi.waitFor(test, { interval: 10 }))
const loading = (seq: number, key: string): Journal.RouterEvent => ({
  _tag: "LoaderStarted",
  seq,
  at: seq,
  route: "city",
  key: Store.DataKey.make(key),
  operationId: `load-${seq}`,
})
const patch = (at: number, label: string): Journal.RouterEvent => ({
  _tag: "RenderPhaseRecorded",
  seq: 0,
  at,
  label,
  millis: 2,
  phase: "dom-patch",
  plan: "update",
  operationId: `patch-${at}`,
  parentIds: ["load-2"],
})

const mount = Effect.gen(function* () {
  const panel = yield* Panel.mount(
    document,
    {
      ...Controls.inert,
    },
    { mode: "popout", open: true },
  )
  const shadow = Option.getOrThrow(Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot))
  const click = (selector: string, text: string) =>
    Option.getOrThrow(
      Arr.findFirst(shadow.querySelectorAll<HTMLElement>(selector), (el) => el.textContent?.includes(text) === true),
    ).click()
  const field = (text: string) => {
    const select = Option.getOrThrow(Option.fromNullOr(shadow.querySelector<HTMLSelectElement>(".event-rules select")))
    const target = Option.getOrThrow(Arr.findFirst(select.options, (option) => option.textContent === text))
    select.selectedIndex = target.index
    select.dispatchEvent(new Event("change", { bubbles: true }))
  }
  const search = (value: string) => {
    const input = Option.getOrThrow(
      Option.fromNullOr(shadow.querySelector<HTMLInputElement>('input[aria-label="Filter timeline"]')),
    )
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const rows = (selector = ".ev-row") =>
    Array.from(shadow.querySelectorAll(selector), (row) => row.querySelector(".ev-seq")?.textContent)
  const rec = () => shadow.querySelector(".rec-pill")?.textContent
  const strip = () => shadow.querySelector(".rule-strip")?.textContent
  const remove = (text: string) => click(".rule-strip button", text)
  const action = (name: string) => click(".event-rules button", name)
  click('[aria-label="Timeline view mode"] button', "Events")
  return { shadow, panel, click, rows, search, rec, strip, remove, action, field }
})

describe("Causal navigation and recording controls in the pop-out", () => {
  it("highlights a chain in journal order, follows a link and clears isolation on history replacement", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { panel, shadow, click, rows, strip, remove } = yield* mount
          panel.event({
            _tag: "KeysExpired",
            seq: 1,
            at: 1,
            keys: ["city:sydney"],
            cause: "explicit",
            operationId: "expire",
          })
          panel.event({ ...loading(2, "city:sydney"), parentIds: ["expire"] })
          panel.event(loading(3, "city:sydney"))
          panel.event(patch(4, "weather-city"))
          panel.event({ ...loading(5, "other"), operationId: "load-2", origin: "server" })
          yield* check(() => expect(rows()).toHaveLength(5))
          click(".ev-row", "weather-city")
          yield* check(() => {
            expect(rows(".ev-row.linked")).toEqual(["1", "2", "·"])
            expect(shadow.querySelectorAll(".causal-steps button")).toHaveLength(3)
            const step = shadow.querySelector(".causal-steps [aria-pressed=true]")
            expect(step?.textContent).toContain("dom-patch")
            expect(step?.querySelector("small")?.textContent).toContain("op 2 → op 3")
            expect(step?.getAttribute("title")).toContain("load-2 → patch-4")
          })
          click(".causal-steps button", "LoaderStarted")
          yield* check(() => expect(rows(".ev-row.selected")).toEqual(["2"]))
          click(".causal-head button", "Isolate chain")
          yield* check(() => {
            expect(strip()).toContain("Causal chain")
            expect(rows()).toEqual(["1", "2", "·"])
          })
          remove("Causal chain")
          yield* check(() => expect(rows()).toHaveLength(5))
          click(".causal-head button", "Isolate chain")
          yield* check(() => expect(rows()).toHaveLength(3))
          panel.replaceEvents([loading(2, "other"), loading(6, "new")])
          yield* check(() => {
            expect(rows()).toEqual(["2", "6"])
            expect(strip()).toBeUndefined()
            expect(rows(".ev-row.linked")).toHaveLength(0)
          })
        }),
      ),
    ))

  it("selects a key across event kinds and searches fields without dropping recorded events", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { panel, click, rows, search, rec, strip, remove, action, field } = yield* mount
          panel.event({ _tag: "KeysExpired", seq: 1, at: 1, keys: ["city:lima", "city:sydney"], cause: "explicit" })
          panel.event(loading(2, "city:sydney"))
          panel.event(loading(3, "city:zurich"))
          yield* check(() => expect(rows()).toHaveLength(3))
          click(".ev-row", "city:lima")
          yield* check(() => field("key = city:sydney"))
          action("Isolate")
          yield* check(() => {
            expect(strip()).toContain("Only · key = city:sydney")
            expect(rows()).toEqual(["1", "2"])
          })
          remove("Only")
          yield* check(() => expect(rows()).toHaveLength(3))
          field("key = city:sydney")
          action("Hide")
          yield* check(() => {
            expect(strip()).toContain("Hidden · key = city:sydney")
            expect(rows()).toEqual(["3"])
            expect(rec()).toContain("3")
          })
          remove("Hidden")
          yield* check(() => expect(rows()).toHaveLength(3))
          search("operationId=load-2")
          yield* check(() => expect(rows()).toEqual(["2"]))
          search("")
          yield* check(() => expect(rows()).toHaveLength(3))
        }),
      ),
    ))

  it("mutes future matches only and resumes recording them when the rule is removed", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { panel, click, rows, rec, strip, remove, action } = yield* mount
          panel.event(patch(1, "original"))
          yield* check(() => expect(rows()).toHaveLength(1))
          click(".ev-row", "original")
          action("Mute")
          yield* check(() => expect(strip()).toContain("Muted · phase = dom-patch"))
          panel.event(patch(2, "discarded"))
          panel.event(loading(3, "city:lima"))
          yield* check(() => {
            expect(rows()).toEqual(["·", "3"])
            expect(rec()).toContain("2")
          })
          remove("Muted")
          yield* check(() => expect(strip()).toBeUndefined())
          panel.event(patch(4, "restored"))
          yield* check(() => {
            expect(rows()).toEqual(["·", "3", "·"])
            expect(rec()).toContain("3")
          })
        }),
      ),
    ))
})
