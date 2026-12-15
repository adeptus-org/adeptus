// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { openPopoutWindow } from "../src/Popout"

afterEach(() => {
  vi.restoreAllMocks()
})

it("ends the pop-out a reused window shows before mounting it again", async () => {
  // The browser hands back the window it already opened under the pop-out's name.
  vi.spyOn(window, "open").mockReturnValue(window)
  const open = new Set<unknown>()
  // happy-dom has no BroadcastChannel; Node's carries messages between instances in this process.
  class Counted extends globalThis.BroadcastChannel {
    constructor(name: string) {
      super(name)
      open.add(this)
    }
    override close() {
      open.delete(this)
      super.close()
    }
  }
  Object.defineProperty(window, "BroadcastChannel", { value: Counted, configurable: true })
  // The panel's shortcuts listen in the bubbling phase; the focus-ring tracker of
  // `@ui-sdk/core` listens once per page while capturing, and stays.
  const keydown = new Set<unknown>()
  const bubbling = (type: string, options: unknown) => type === "keydown" && options === undefined
  const add = document.addEventListener.bind(document)
  const remove = document.removeEventListener.bind(document)
  vi.spyOn(document, "addEventListener").mockImplementation((type, listener, options) => {
    if (bubbling(type, options)) keydown.add(listener)
    add(type, listener, options)
  })
  vi.spyOn(document, "removeEventListener").mockImplementation((type, listener, options) => {
    if (bubbling(type, options)) keydown.delete(listener)
    remove(type, listener, options)
  })
  const mounted = () => document.querySelectorAll("[data-adeptus-devtools]").length
  const panel = () => document.querySelector("[data-adeptus-devtools]")

  expect(openPopoutWindow(document, { channelName: "adeptus:reused-window" })).toBe(window)
  await vi.waitFor(() => expect(mounted()).toBe(1))
  const first = panel()
  expect(openPopoutWindow(document, { channelName: "adeptus:reused-window" })).toBe(window)
  await vi.waitFor(() => expect(panel()).not.toBe(first))
  expect(mounted()).toBe(1)
  await vi.waitFor(() => {
    expect(open.size).toBe(1)
    expect(keydown.size).toBe(1)
  })

  window.dispatchEvent(new Event("beforeunload"))
  await vi.waitFor(() => {
    expect(open.size).toBe(0)
    expect(keydown.size).toBe(0)
    expect(mounted()).toBe(0)
  })
})
