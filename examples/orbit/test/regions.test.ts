// @vitest-environment happy-dom
import { Effect, Option } from "effect"
import { renderer } from "@adeptus/core/renderer/template"
import type { ReadyProps } from "@adeptus/core/web"
import { input, route } from "../src/regions/fixture"
import { projected } from "../src/regions/projected"
import { expect, it } from "vite-plus/test"
import { CaseId, Phase, patch, probe, source } from "../src/regions"

it("rejects the nested region when it first becomes reachable, including a late patch", () => {
  for (const reading of Phase.literals) {
    expect(probe("nested", "Loading", reading)).toMatchObject({ ok: true, regions: ["mission"] })
    const rejected = { ok: false, reason: "NestedRegion", detail: "reading" }
    expect(probe("nested", "Ready", reading)).toEqual(rejected)
    expect(patch("nested", reading)).toEqual(rejected)
  }
})

it("keeps sibling regions addressable even when the second value arrives first", () => {
  for (const composition of ["siblings", "grouped"] as const) {
    expect(probe(composition, "Loading", "Ready")).toMatchObject({
      ok: true,
      regions: ["mission", "reading"],
      html: expect.stringContaining("18,6 °C"),
    })
    expect(probe(composition, "Ready", "Loading")).toMatchObject({
      ok: true,
      regions: ["mission", "reading"],
      html: expect.stringContaining("Aura"),
    })
    expect(patch(composition, "Ready")).toEqual({ ok: true, regions: ["mission"], html: "Aura" })
  }
})

it("distinguishes local component ownership from projection by the page", () => {
  for (const reading of Phase.literals) {
    expect(probe("owned", "Ready", reading)).toMatchObject({
      ok: false,
      reason: "RegionInComponent",
      detail: "reading",
    })
    expect(probe("projected", "Ready", reading)).toMatchObject({ ok: true, regions: ["reading"] })
  }
  expect(patch("projected", "Loading")).toEqual({ ok: true, regions: ["reading"], html: "18,6 °C" })
})

it("exposes the executed templates as source for the lab", () => {
  for (const id of CaseId.literals) {
    expect(source[id]).toContain("Page.template")
    expect(source[id]).toContain("ui.stream(")
  }
})

it("preserves the projected element and local state on both sides of its arrival", async ({ onTestFinished }) => {
  type Props = ReadyProps<typeof route>
  const controller = new AbortController()
  const host = document.createElement("main")
  document.body.append(host)
  onTestFinished(() => {
    controller.abort()
    host.remove()
  })
  const initial = probe("projected", "Loading", "Loading")
  if (!initial.ok) throw Error(initial.reason)
  host.innerHTML = initial.html

  let update: Parameters<Props["onUpdate"]>[0] = () => {
    throw Error("No listener")
  }
  const props: Props = {
    ...input("Loading", "Loading"),
    document,
    signal: controller.signal,
    onUpdate: (listener) => {
      update = listener
    },
    run: (effect) => void Effect.runFork(effect, { signal: controller.signal }),
    urlAt: () => Option.none(),
    store: { update: () => {}, invalidate: () => {} },
    linkState: () => {},
    navigate: () => {},
    back: () => {},
    forward: () => {},
    actionState: () => {},
    submitState: () => {},
    onPage: () => {},
    beforePage: () => {},
    retryResource: () => {},
    follow: () => {},
  }

  const button = host.querySelector("button")
  const region = host.querySelector("[data-router-region]")
  expect(renderer.mount(projected, props, Option.fromNullishOr(host.firstElementChild))).toBe(host.firstElementChild)
  button?.click()
  const count = () => host.querySelector("[data-count]")?.textContent
  await expect.poll(count).toBe("1")
  expect(region?.textContent).toBe("Esperando…")
  update({ ...props, resources: input("Loading", "Ready").resources })
  expect(region?.textContent).toBe("18,6 °C")
  expect(count()).toBe("1")
  button?.click()
  await expect.poll(count).toBe("2")
  expect(host.querySelector("[data-router-region]")).toBe(region)
  expect(region?.textContent).toBe("18,6 °C")
})
