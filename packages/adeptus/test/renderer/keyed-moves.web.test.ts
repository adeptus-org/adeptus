// @vitest-environment happy-dom
// Keyed children are brought to a new order by moving as few of them as can be: a
// row taken out of a long list moves none of the rows after it.
import { Context, Effect, Option, Result } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { describe as describeTemplate, uiIn } from "../../src/renderer/template"
import { mountDescription } from "../../src/renderer/template/TemplateDom"
import { staying } from "../../src/renderer/template/Moves"

const ui = uiIn(Context.empty())
const list = (keys: ReadonlyArray<string>) =>
  Result.getOrThrow(
    describeTemplate(ui.el("ul", {}, ...keys.map((key) => ui.el("li", { key }, key))), {
      render: Option.none(),
      prefix: "",
      cache: Option.none(),
    }),
  ).node

const mounted = (keys: ReadonlyArray<string>) => {
  const controller = new AbortController()
  const view = mountDescription(
    {
      document,
      signal: controller.signal,
      services: Context.empty(),
      run: (effect: Effect.Effect<unknown>) => {
        void Effect.runPromise(effect)
      },
    } as unknown as Parameters<typeof mountDescription>[0],
    Option.none(),
    list(keys),
  )
  const root = view.root as HTMLUListElement
  document.body.append(root)
  return {
    root,
    update: (next: ReadonlyArray<string>) => view.update(list(next), false),
    end: () => controller.abort(),
  }
}

/** Each node the parent inserts that it already held: a move. */
const countingMoves = (parent: Node) => {
  const moved: Array<string> = []
  const insert = parent.insertBefore.bind(parent)
  vi.spyOn(parent, "insertBefore").mockImplementation(<T extends Node>(node: T, child: Node | null): T => {
    if (node.parentNode === parent) moved.push(node.textContent ?? "")
    return insert(node, child)
  })
  return moved
}

const keys = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `k${from + i}`)
const shown = (root: Element) => Array.from(root.children, (child) => child.textContent)

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe("keyed children", () => {
  it("takes one row out of ten thousand without moving any other", { timeout: 60_000 }, () => {
    const rows = keys(10_000)
    const view = mounted(rows)
    const kept = Array.from(view.root.children)
    const moved = countingMoves(view.root)
    const next = rows.filter((key) => key !== "k5000")
    view.update(next)
    expect(moved).toEqual([])
    expect(shown(view.root)).toEqual(next)
    expect(Array.from(view.root.children)).toEqual(kept.filter((row) => row.textContent !== "k5000"))
    view.end()
  })

  it.each([
    ["inserts in the middle", ["a", "b", "c", "d"], ["a", "b", "x", "c", "d"], []],
    ["removes at both ends", ["a", "b", "c", "d"], ["b", "c"], []],
    ["swaps two rows", ["a", "b", "c", "d", "e"], ["a", "d", "c", "b", "e"], ["b", "c"]],
    ["moves the last row first", ["a", "b", "c", "d"], ["d", "a", "b", "c"], ["d"]],
    ["moves the first row last", ["a", "b", "c", "d"], ["b", "c", "d", "a"], ["a"]],
    ["reverses", ["a", "b", "c", "d"], ["d", "c", "b", "a"], ["c", "b", "a"]],
    ["replaces everything", ["a", "b"], ["x", "y", "z"], []],
    ["shuffles with new and gone rows", ["a", "b", "c", "d", "e", "f"], ["f", "x", "b", "a", "e", "y"], ["f", "a"]],
  ] as const)("%s, reusing each kept row and moving the fewest", (_, from, to, moves) => {
    const view = mounted(from)
    const before = new Map(Array.from(view.root.children, (row) => [row.textContent, row]))
    const moved = countingMoves(view.root)
    view.update(to)
    expect(shown(view.root)).toEqual(to)
    for (const row of view.root.children) {
      if (before.has(row.textContent)) expect(row).toBe(before.get(row.textContent))
    }
    expect(moved.length).toBe(moves.length)
    view.end()
  })

  it("keeps a focused row where it stands while the others move around it", () => {
    const view = mounted(["a", "b", "c", "d"])
    const focused = view.root.children[0] as HTMLLIElement
    focused.tabIndex = -1
    focused.focus()
    const moved = countingMoves(view.root)
    view.update(["b", "c", "d", "a"])
    expect(shown(view.root)).toEqual(["b", "c", "d", "a"])
    expect(moved).not.toContain("a")
    expect(document.activeElement).toBe(focused)
    view.end()
  })
})

describe("staying", () => {
  it("keeps the longest run of rows already in order", () => {
    const run = staying([0, 1, 3, 2, 4], -1)
    expect(run.size).toBe(4)
    expect([...run]).toEqual(expect.arrayContaining([0, 1, 4]))
    expect(staying([3, 2, 1, 0], -1).size).toBe(1)
    expect([...staying([-1, 0, -1, 1, 2], -1)]).toEqual([1, 3, 4])
  })

  it("keeps a pinned row even when a longer run leaves it out", () => {
    expect([...staying([3, 0, 1, 2], 0)]).toEqual([0])
    expect([...staying([1, 2, 3, 0], 3)]).toEqual([3])
  })
})
