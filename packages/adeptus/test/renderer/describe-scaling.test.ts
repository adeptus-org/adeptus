// Describing a template takes time in proportion to its size: siblings, and the texts
// joined among them, are gathered in one pass.
import { Context, Option, Result } from "effect"
import { expect, it } from "vitest"
import { describe, uiIn } from "../../src/renderer/template"

const ui = uiIn(Context.empty())
const writing = { server: true, render: Option.none(), prefix: "", cache: Option.none() }

/** `count` siblings: rows, and between them two texts side by side. */
const siblings = (count: number) =>
  ui.el("tbody", {}, ...Array.from({ length: count }, (_, i) => i % 2 === 0 ? ui.el("tr", {}, String(i)) : ui.fragment("a", "b")))

const timed = (count: number) => {
  const root = siblings(count)
  const start = performance.now()
  const described = Result.getOrThrow(describe(root, writing))
  return { ms: performance.now() - start, children: described.node.children.length }
}

/** The fastest of a few runs: what the describing costs, less what else the machine did. */
const fastest = (count: number) => Math.min(...Array.from({ length: 4 }, () => timed(count).ms))

it("describes eight times the siblings in about eight times the time", () => {
  timed(2_000)
  expect(timed(32_000).children).toBe(32_000)
  // Linear is about 8; a pass per sibling would be about 64.
  expect(fastest(32_000) / Math.max(fastest(4_000), 1)).toBeLessThan(24)
}, 60_000)

it("joins adjacent texts and drops empty ones", () => {
  const described = Result.getOrThrow(describe(ui.el("p", {}, "a", "", "b", ui.el("br", {}), "", "c", "d"), writing))
  expect(described.node.children.map((child) => child._tag === "Text" ? child.text : child.tag)).toEqual(["ab", "br", "cd"])
})

it("checks each name every time it is written, whether it passed before or not", () => {
  const twice = (attrs: Record<string, string>) => [0, 1].map(() => describe(ui.el("p", attrs), writing))
  for (const result of twice({ "data-ok": "1", title: "t" })) expect(Result.isSuccess(result)).toBe(true)
  for (const result of twice({ onclick: "x" })) expect(Result.isFailure(result) && result.failure.reason).toBe("InvalidAttribute")
  for (const result of twice({ "bad name": "x" })) expect(Result.isFailure(result) && result.failure.reason).toBe("InvalidAttribute")
  for (const _ of [0, 1]) {
    const result = describe(ui.el("iframe", {}), writing)
    expect(Result.isFailure(result) && result.failure.reason).toBe("UnsupportedTag")
  }
})
