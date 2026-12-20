// @vitest-environment happy-dom
import { Effect, SubscriptionRef } from "effect"
import { describe, expect, it, vi } from "@effect/vitest"
import type { Inspector, Journal } from "@adeptus/core"
import type * as ChannelProtocol from "../src/ChannelProtocol"
import * as Panel from "../src/Panel"
import { Selection } from "../src/Selection"
import { Timeline } from "../src/Timeline"
import type { BridgeCommand } from "../src/BridgeProtocol"
import * as Controls from "../src/Controls"

const controls = () => ({ ...Controls.inert, command: vi.fn(), highlightAncestor: vi.fn() })
type Actions = ReturnType<typeof controls>

/** The commands of one kind the panel sent. */
const sent = (actions: Actions, tag: BridgeCommand["_tag"]) =>
  actions.command.mock.calls.map(([command]) => command).filter((command) => command._tag === tag)

/** The services of a panel that is not drawn. */
const services = () =>
  Panel.services({ document, controls: controls(), mode: "popout", size: 3, initialOpen: true, redaction: [] })

const event = (seq: number): Journal.RouterEvent => ({
  _tag: "KeysExpired",
  seq,
  at: seq,
  cause: "explicit",
  keys: [`key-${seq}`],
})

const snapshot: Inspector.RouterInspectionSnapshot = {
  href: "/",
  screen: "Ready",
  pending: null,
  origin: null,
  levels: [],
  routes: [],
  cache: [],
  optimistic: [],
  held: [],
  rules: [],
}

const pick = (mode: ChannelProtocol.PickedRegionInfo["override"]): ChannelProtocol.PickedElementInfo => ({
  selector: "article",
  tagName: "article",
  routeId: "home",
  levelKind: "page",
  key: "home",
  guarded: false,
  serviceKeys: [],
  builtFrom: [],
  dependents: [],
  screen: { handleId: "screen", routeId: "home", realScreen: "Ready", override: "live" },
  ancestors: [
    {
      id: "page",
      kind: "page",
      label: "Home",
      ownsScreen: true,
      regions: [
        { handleId: "notes", regionId: "r1", name: "Notes", realState: "Ready", override: mode },
        { handleId: "tasks", regionId: "r2", name: "Tasks", realState: "Ready", override: "error" },
      ],
    },
  ],
})

const press = (target: EventTarget, key: string, modifiers: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...modifiers })
  target.dispatchEvent(e)
  return e
}

const eventually = (check: () => void) => vi.waitFor(check, { interval: 10 })

const withPanel = (
  test: (panel: Panel.Panel, shadow: ShadowRoot, actions: Actions) => Promise<void>,
  mode: "popout" | "docked" = "popout",
) =>
  Effect.gen(function* () {
    const actions = controls()
    const panel = yield* Panel.mount(document, actions, { open: true, mode })
    const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
    yield* Effect.promise(() => test(panel, shadow, actions))
  })

describe("DevTools panel interactions", () => {
  it.live("filters the command list, runs the highlighted item, and returns focus after closing", () =>
    withPanel(async (_panel, shadow, actions) => {
      const button = shadow.querySelector<HTMLButtonElement>(".kbd-btn")!
      button.focus()
      button.click()
      await eventually(() => expect(shadow.activeElement?.getAttribute("role")).toBe("combobox"))
      const field = shadow.querySelector<HTMLInputElement>(".palette-input")!
      expect(field.closest('[role="dialog"]')).not.toBeNull()
      field.value = "3G"
      field.dispatchEvent(new Event("input", { bubbles: true }))
      await eventually(() => expect(shadow.querySelectorAll(".palette-item:not([hidden])")).toHaveLength(2))
      press(field, "ArrowDown")
      await eventually(() =>
        expect(shadow.querySelector(".palette-item[data-highlighted]")?.textContent).toContain("Fast 3G"),
      )
      press(field, "Enter")
      await eventually(() => expect(shadow.querySelector('[role="dialog"]')).toBeNull())
      expect(sent(actions, "SetChaosRule")).toEqual([
        { _tag: "SetChaosRule", rule: expect.objectContaining({ delayMillis: 150 }) },
      ])
      expect(shadow.activeElement).toBe(button)
      press(button, "k", { ctrlKey: true })
      await eventually(() => expect(shadow.activeElement?.getAttribute("role")).toBe("combobox"))
      const reopened = shadow.querySelector<HTMLInputElement>(".palette-input")!
      expect(reopened.value).toBe("")
      press(reopened, "Escape")
      await eventually(() => expect(shadow.querySelector('[role="dialog"]')).toBeNull())
    }),
  )

  it.live("respects a shadow input and consumed shortcuts, yet steps on bare arrow keys", () =>
    withPanel(async (panel, shadow, actions) => {
      panel.event(event(1))
      panel.event(event(2))
      await eventually(() => expect(shadow.querySelector(".scrub-info")?.textContent).toContain("#2"))
      const field = shadow.querySelector<HTMLInputElement>(".url-bar input")!
      field.focus()
      field.value = "/editing"
      press(field, "ArrowLeft")
      press(field, "ArrowRight")
      press(field, "Escape")
      const content = shadow.querySelector<HTMLElement>(".sheet")!
      content.addEventListener("keydown", (e) => e.preventDefault(), { once: true })
      press(content, "ArrowLeft")
      press(content, "ArrowLeft", { isComposing: true })
      press(content, "ArrowLeft", { metaKey: true })
      press(content, "ArrowLeft")
      await eventually(() => expect(actions.command).toHaveBeenCalledWith({ _tag: "Travel", seq: 1 }))
      expect(sent(actions, "Travel")).toHaveLength(1)
      expect(sent(actions, "Resume")).toEqual([])
      expect(field.value).toBe("/editing")
    }),
  )

  it.live("restores an editor that opened the dialog and handles Escape without resuming travel", () =>
    withPanel(async (panel, shadow, actions) => {
      panel.setTravelling(4)
      const editor = shadow.querySelector<HTMLInputElement>(".url-bar input")!
      editor.focus()
      press(editor, "k", { metaKey: true })
      await eventually(() => expect(shadow.activeElement?.getAttribute("role")).toBe("combobox"))
      const search = shadow.querySelector<HTMLInputElement>(".palette-input")!
      search.value = "no matching option"
      search.dispatchEvent(new Event("input", { bubbles: true }))
      await eventually(() => expect(shadow.querySelector(".palette-empty[data-empty]")).not.toBeNull())
      press(search, "Enter")
      press(search, "Escape")
      await eventually(() => expect(search.value).toBe(""))
      expect(shadow.activeElement).toBe(search)
      press(search, "Escape")
      await eventually(() => expect(shadow.activeElement === editor).toBe(true))
      expect(sent(actions, "Resume")).toEqual([])
      expect(sent(actions, "SetChaosRule")).toEqual([])
    }),
  )

  it.live("moves the closed launcher with unmodified arrows and remembers its corner", () =>
    withPanel(async (_panel, shadow) => {
      shadow.querySelector<HTMLButtonElement>('[title="Close drawer"]')!.click()
      const launcher = () => shadow.querySelector<HTMLButtonElement>(".launcher")
      await eventually(() => expect(launcher()?.dataset.corner).toBe("bottom-right"))
      const button = launcher()
      if (!button) throw new Error("Missing launcher")
      try {
        expect(press(button, "ArrowLeft", { altKey: true }).defaultPrevented).toBe(false)
        expect(press(button, "ArrowUp").defaultPrevented).toBe(true)
        await eventually(() => expect(launcher()?.dataset.corner).toBe("top-right"))
        press(button, "ArrowLeft")
        await eventually(() => expect(launcher()?.dataset.corner).toBe("top-left"))
        expect(localStorage.getItem("adeptus:devtools")).toContain('"launcherCorner":"top-left"')
        button.click()
        await eventually(() => expect(shadow.querySelector(".kbd-btn")).not.toBeNull())
      } finally {
        localStorage.removeItem("adeptus:devtools")
      }
    }, "docked"),
  )

  it.live("discards pending events on replay and leaves application shortcuts alone when closed", () =>
    withPanel(async (panel, shadow) => {
      panel.event(event(1))
      panel.event(event(2))
      panel.replaceEvents([event(3)])
      panel.event(event(4))
      await eventually(() => expect(shadow.querySelector(".rec-pill")?.textContent).toContain("2"))
      shadow.querySelector<HTMLButtonElement>('[title="Close drawer"]')!.click()
      await eventually(() => expect(shadow.querySelector(".launcher")).not.toBeNull())
      expect(press(document.body, "k", { ctrlKey: true }).defaultPrevented).toBe(false)
      expect(press(document.body, "ArrowLeft", { altKey: true }).defaultPrevented).toBe(false)
      shadow.querySelector<HTMLButtonElement>(".launcher")!.click()
      await eventually(() => expect(shadow.querySelector(".kbd-btn")).not.toBeNull())
      expect(shadow.querySelector(".palette-panel")).toBeNull()
    }, "docked"),
  )

  it.live("keeps inactive tabs empty and reconciles network profiles with snapshots", () =>
    withPanel(async (panel, shadow) => {
      panel.snapshot({
        ...snapshot,
        rules: [{ id: "profile-network", target: "loader", match: "*", delayMillis: 150, enabled: true }],
      })
      await eventually(() => expect(shadow.querySelector(".net-badge")).not.toBeNull())
      const tabs = shadow.querySelector<HTMLElement>('[aria-label="DevTools sections"]')!
      expect(tabs.getAttribute("aria-orientation")).toBe("vertical")
      expect(shadow.querySelectorAll('[role="tabpanel"]')).toHaveLength(8)
      expect(shadow.querySelectorAll('[role="tabpanel"][hidden] > *')).toHaveLength(0)
      expect(shadow.querySelector(".ui-split")).not.toBeNull()
      Array.from(tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
        .find((tab) => tab.textContent === "Cache")!
        .click()
      await eventually(() => expect(shadow.textContent).toContain("Cache entries"))
      expect(shadow.querySelector(".ui-split")).toBeNull()
      panel.snapshot(snapshot)
      await eventually(() => expect(shadow.querySelector(".net-badge")).toBeNull())
      tabs.querySelector<HTMLButtonElement>('[role="tab"]')!.click()
      await eventually(() => expect(shadow.querySelector(".ui-split")).not.toBeNull())
    }),
  )

  it.effect("retains the selected ancestor on refresh and follows the next explicit pick", () =>
    Effect.gen(function* () {
      const selection = yield* Selection
      const page = pick("live")
      const info: ChannelProtocol.PickedElementInfo = {
        ...page,
        ancestors: [
          ...(page.ancestors ?? []),
          { id: "title", kind: "component", label: "Title", regions: [], ownsScreen: false },
        ],
      }
      yield* selection.setPicked({ ...info, focusId: "title" })
      expect(yield* SubscriptionRef.get(selection.selectedAncestorId)).toBe("title")
      selection.ancestorTree.instance.api.setValue("page")
      yield* selection.setPicked(info)
      expect(yield* SubscriptionRef.get(selection.selectedAncestorId)).toBe("page")
      yield* selection.setPicked({ ...info, focusId: "title" })
      expect(selection.ancestorTree.instance.api.getValue()).toBe("title")
      yield* selection.setPicked(null)
      expect(yield* SubscriptionRef.get(selection.selectedAncestorId)).toBeUndefined()
      expect(selection.ancestorTree.instance.api.getValue()).toBeNull()
    }).pipe(Effect.provide(services())),
  )

  it.live.each(["docked", "popout"] as const)(
    "previews without changing the pinned ancestor and locates it in %s mode",
    (mode) =>
      withPanel(async (panel, shadow, actions) => {
        const page = pick("live")
        const info = {
          ...page,
          focusId: "counter",
          ancestors: [
            ...(page.ancestors ?? []),
            { id: "row", label: "Row", kind: "component", ownsScreen: false, regions: [] },
            { id: "counter", label: "Counter", kind: "component", ownsScreen: false, regions: [] },
          ],
        } satisfies ChannelProtocol.PickedElementInfo
        const rows = () =>
          Array.from(shadow.querySelectorAll<HTMLElement>('.anc-tree[aria-label="Component ancestor tree"] .anc-row'))
        const show = (handleId: string, preview: boolean) =>
          eventually(() =>
            expect(actions.highlightAncestor).toHaveBeenLastCalledWith({ _tag: "Show", handleId, preview }),
          )
        const clear = () =>
          eventually(() => expect(actions.highlightAncestor).toHaveBeenLastCalledWith({ _tag: "Clear" }))
        panel.setPicked(info)
        await show("counter", false)
        await eventually(() => expect(rows()).toHaveLength(3))
        rows()[1].dispatchEvent(new Event("pointermove"))
        await show("row", true)
        expect(rows()[2].classList.contains("on")).toBe(true)
        rows()[1].dispatchEvent(new Event("pointerleave"))
        await show("counter", false)
        rows()[2].focus()
        press(rows()[2], "ArrowUp")
        await eventually(() => expect(shadow.activeElement).toBe(rows()[1]))
        await show("row", true)
        expect(rows()[2].getAttribute("aria-selected")).toBe("true")
        press(rows()[1], "Enter")
        await show("row", false)
        await eventually(() => expect(rows()[1].classList.contains("on")).toBe(true))
        panel.setHighlightStatus("row", "below")
        await eventually(() => expect(shadow.querySelector(".anc-locate")?.textContent).toContain("below"))
        panel.setHighlightStatus("counter", "visible")
        shadow.querySelector<HTMLButtonElement>(".anc-locate button")!.click()
        await eventually(() =>
          expect(actions.highlightAncestor).toHaveBeenLastCalledWith({ _tag: "ScrollIntoView", handleId: "row" }),
        )
        press(rows()[1], "Escape")
        await clear()
        expect(rows()[1].classList.contains("on")).toBe(true)
        shadow.querySelector<HTMLButtonElement>(".anc-toggle")!.click()
        await show("row", false)
        rows()[0].click()
        await show("page", false)
        panel.setPicked(null)
        await clear()
      }, mode),
  )

  it.live("explains identity for the selected mount and suggests keys only for positional local state", () =>
    withPanel(async (panel, shadow) => {
      const page = pick("live")
      const ancestor = (
        id: string,
        identity: NonNullable<ChannelProtocol.PickedComponentInfo["identity"]>,
      ): ChannelProtocol.PickedAncestor => ({
        id,
        label: id,
        kind: "component",
        ownsScreen: false,
        regions: [],
        component: { handleId: id, identity, uses: [], props: {}, follows: {}, hasPropOverride: false },
      })
      const ancestors = [
        ...(page.ancestors ?? []),
        ancestor("Wrapper", { kind: "position", value: "0", local: false }),
        ancestor("Row", { kind: "key", value: "quito", local: true }),
        ancestor("Counter", { kind: "position", value: "2", local: true }),
      ]
      const focus = (focusId: string) => panel.setPicked({ ...page, ancestors, focusId })
      const body = () => shadow.querySelector(".insp-body")?.textContent
      focus("Counter")
      await eventually(() => expect(body()).toContain("Logical position 2"))
      expect(shadow.querySelectorAll(".anc-state")).toHaveLength(2)
      expect(shadow.querySelector(".anc-key")?.textContent).toBe('"quito"')
      expect(body()).toContain("Local state")
      expect(body()).toContain("stable key")
      focus("Row")
      await eventually(() => expect(body()).toContain('Explicit key "quito"'))
      expect(body()).not.toContain("stable key")
      focus("Wrapper")
      await eventually(() => expect(body()).toContain("Logical position 0"))
      expect(body()).toContain("No local state")
      expect(body()).not.toContain("stable key")
      focus("page")
      await eventually(() => expect(body()).not.toContain("Mount identity"))
    }),
  )

  it.live("keeps screen and region segmented controls independent and prevents override echoes", () =>
    withPanel(async (panel, shadow, actions) => {
      panel.setPicked(pick("live"))
      await eventually(() => expect(shadow.querySelectorAll(".rs-seg")).toHaveLength(3))
      const selected = () =>
        Array.from(shadow.querySelectorAll('.rs-seg [aria-checked="true"]'), (el) => el.textContent)
      expect(selected()).toEqual(["Live", "Live", "Error"])
      const notes = shadow.querySelector<HTMLElement>('[aria-label="Notes render state"]')!
      const first = notes.querySelector<HTMLButtonElement>('[aria-checked="true"]')!
      first.focus()
      press(first, "ArrowRight")
      await eventually(() => expect(selected()).toEqual(["Live", "Loading", "Error"]))
      expect(sent(actions, "OverrideRegionState")).toEqual([
        { _tag: "OverrideRegionState", handleId: "notes", mode: "loading" },
      ])
      expect(sent(actions, "OverrideScreenState")).toEqual([])
      expect(sent(actions, "Travel")).toEqual([])
      panel.setPicked(pick("error"))
      await eventually(() => expect(selected()).toEqual(["Live", "Error", "Error"]))
      expect(sent(actions, "OverrideRegionState")).toHaveLength(1)
      expect(shadow.querySelectorAll(".detail-col .ui-scroll-root")).toHaveLength(1)
      shadow.querySelectorAll<HTMLButtonElement>(".insp-tab")[1].click()
      await eventually(() => expect(shadow.querySelector(".rs-seg")).toBeNull())
      expect(shadow.querySelectorAll(".detail-col .ui-scroll-root")).toHaveLength(1)
    }),
  )

  it.effect("bounds replay and incoming batches, releases obsolete controls and avoids attributing unrelated DOM", () =>
    Effect.gen(function* () {
      const timeline = yield* Timeline
      const selection = yield* Selection
      yield* timeline.ingestEvents([event(1), event(2)])
      yield* timeline.ingestEvents([event(3), event(4)])
      expect((yield* SubscriptionRef.get(timeline.rawEvents)).items.map((e) => e.seq)).toEqual([2, 3, 4])
      yield* timeline.replaceEvents([event(5), event(6), event(7), event(8)])
      expect((yield* SubscriptionRef.get(timeline.entries)).items.map((e) => e.journalSeq)).toEqual([6, 7, 8])
      yield* timeline.recordDomChange([document.body])
      const last = (yield* SubscriptionRef.get(timeline.entries)).at(-1)!
      expect(last.causedBySeq).toBeUndefined()
      expect(last.raw).toEqual(["body"])
      yield* selection.setPicked(pick("live"))
      expect(selection.renderStateControls.size).toBe(3)
      yield* selection.setPicked(null)
      expect(selection.renderStateControls.size).toBe(0)
    }).pipe(Effect.provide(services())),
  )
})

it.live.each(["docked", "popout"] as const)("keeps Pick and X-Ray independent in %s", (mode) =>
  withPanel(async (panel, shadow, actions) => {
    const tool = (name: string) => shadow.querySelector<HTMLButtonElement>(`button.inspect-tool[aria-label="${name}"]`)!
    tool("X-Ray").click()
    await eventually(() => expect(tool("X-Ray").getAttribute("aria-pressed")).toBe("true"))
    expect(actions.command).toHaveBeenLastCalledWith({ _tag: "StartXray" })
    expect(tool("Pick").getAttribute("aria-pressed")).toBe("false")
    tool("Pick").click()
    await eventually(() => expect(tool("Pick").title).toBe("Cancel element picker"))
    expect(actions.command).toHaveBeenLastCalledWith({ _tag: "StartPick" })
    expect(tool("Pick").getAttribute("aria-pressed")).toBe("true")
    panel.setPicking(false)
    await eventually(() => expect(tool("Pick").getAttribute("aria-pressed")).toBe("false"))
    expect(tool("X-Ray").getAttribute("aria-pressed")).toBe("true")
    tool("X-Ray").click()
    await eventually(() => expect(actions.command).toHaveBeenLastCalledWith({ _tag: "StopXray" }))
  }, mode),
)

it.live("follows the inspected tab when an app cancels picking, disconnects or uses the older protocol", () =>
  withPanel(async (panel, shadow, actions) => {
    const base: ChannelProtocol.TabSummary = {
      tabId: "first",
      title: "Weather",
      origin: "http://localhost",
      href: "/city/zurich",
      focused: true,
      failures: 0,
      eventCount: 1,
      heldCount: 0,
      lastSeen: 1,
    }
    const active = { ...base, inspectionTools: { picking: true, xray: true } }
    const legacy = { ...base, tabId: "legacy", focused: false }
    const states = () =>
      Array.from(shadow.querySelectorAll("button.inspect-tool"), (button) => button.getAttribute("aria-pressed"))
    panel.setTabs([active, legacy], "first", true, 1)
    await eventually(() => expect(states()).toEqual(["true", "true"]))
    panel.setTabs([{ ...active, inspectionTools: { picking: false, xray: true } }, legacy], "first", true, 2)
    await eventually(() => expect(states()).toEqual(["false", "true"]))
    panel.setTabs([active, legacy], "legacy", true, 3)
    await eventually(() => expect(states()).toEqual(["false", "false"]))
    panel.setTabs([active, legacy], "first", true, 4)
    await eventually(() => expect(states()).toEqual(["true", "true"]))
    panel.setTabs([], "first", false, 5)
    await eventually(() => expect(states()).toEqual(["false", "false"]))
    expect(actions.command).not.toHaveBeenCalled()
  }),
)
