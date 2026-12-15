// Describing a template takes time in proportion to its size: siblings, and the texts
// joined among them, are gathered in one pass.
import { Context, Option, Result } from "effect"
import { expect, it } from "vitest"
import { describe, uiIn } from "../../src/renderer/template"
import { cpuMillis, leastOf } from "../support/cpu"

const ui = uiIn(Context.empty())
const writing = { server: true, render: Option.none(), prefix: "", cache: Option.none() }

/** `count` siblings: rows, and between them two texts side by side. */
const siblings = (count: number) =>
  ui.el(
    "tbody",
    {},
    ...Array.from({ length: count }, (_, i) => (i % 2 === 0 ? ui.el("tr", {}, String(i)) : ui.fragment("a", "b"))),
  )

/** The CPU time of describing every template given, one after another. */
const describing = (roots: ReadonlyArray<ReturnType<typeof siblings>>) => () =>
  cpuMillis(() => {
    for (const root of roots) Result.getOrThrow(describe(root, writing))
  })

it("describes sixteen times the siblings in about sixteen times the time", () => {
  expect(Result.getOrThrow(describe(siblings(32_000), writing)).node.children.length).toBe(32_000)
  const one = [siblings(32_000)]
  const sixteen = Array.from({ length: 16 }, () => siblings(2_000))
  // The same siblings in all: one template of them or sixteen. Linear is about 1; a pass
  // per sibling would be about 16.
  expect(leastOf(4, describing(one)) / leastOf(4, describing(sixteen))).toBeLessThan(4)
}, 60_000)

it("joins adjacent texts and drops empty ones", () => {
  const described = Result.getOrThrow(describe(ui.el("p", {}, "a", "", "b", ui.el("br", {}), "", "c", "d"), writing))
  expect(described.node.children.map((child) => (child._tag === "Text" ? child.text : child.tag))).toEqual([
    "ab",
    "br",
    "cd",
  ])
})

it("checks each name every time it is written, whether it passed before or not", () => {
  const twice = (attrs: Record<string, string>) => [0, 1].map(() => describe(ui.el("p", attrs), writing))
  for (const result of twice({ "data-ok": "1", title: "t" })) expect(Result.isSuccess(result)).toBe(true)
  for (const result of twice({ onclick: "x" }))
    expect(Result.isFailure(result) && result.failure.reason).toBe("InvalidAttribute")
  for (const result of twice({ "bad name": "x" }))
    expect(Result.isFailure(result) && result.failure.reason).toBe("InvalidAttribute")
  for (const _ of [0, 1]) {
    const result = describe(ui.el("iframe", {}), writing)
    expect(Result.isFailure(result) && result.failure.reason).toBe("UnsupportedTag")
  }
})
