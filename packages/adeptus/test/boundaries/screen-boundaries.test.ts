// What a screen is (its pages, its views, their table and fallbacks) is declared
// without a document: the template renderer and the server read it with none. Drawing
// it into a document is dom/'s, shared by the browser and the server, which mounts
// the same outlet over a request's parsed document. So dom/ may import screen/,
// never the other way, and nothing in screen/ names the DOM.
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { filesIn, localImportsOf, namesIn, src } from "../support/boundaries"

const screen = join(src, "screen")
const files = filesIn(screen)

/** Names of the DOM a module of screen/ must not say: its globals and its node types. */
const domNames = new Set([
  "Document",
  "Element",
  "Node",
  "Event",
  "EventTarget",
  "Window",
  "document",
  "window",
  "globalThis",
])
const isDomName = (name: string) => domNames.has(name) || /^HTML\w*Element$/.test(name)

describe("screen/", () => {
  it("knows its modules", () => {
    expect(files).toContain(join(screen, "page/Page.ts"))
    expect(files).toContain(join(screen, "view/ViewRegistry.ts"))
  })

  it("imports nothing of dom/ or web/", () => {
    const outside = [join(src, "dom"), join(src, "web")]
    const breaches = files.flatMap((file) =>
      localImportsOf(file)
        .filter((imported) => outside.some((dir) => imported.startsWith(dir + "/")))
        .map((imported) => `${relative(src, file)} → ${relative(src, imported)}`),
    )
    expect(breaches).toEqual([])
  })

  it("names no DOM type or global in its code", () => {
    const said = files.flatMap((file) =>
      [...namesIn(file)].filter(isDomName).map((name) => `${relative(src, file)}: ${name}`),
    )
    expect(said).toEqual([])
  })

  it("tells a DOM module when it sees one", () => {
    // The check itself: the Dom service, which holds a document, would be refused here.
    expect([...namesIn(join(src, "dom/Dom.ts"))].filter(isDomName)).toContain("Document")
    expect(localImportsOf(join(src, "dom/outlet/Outlet.ts"))).toContain(join(src, "dom/Dom.ts"))
  })
})
