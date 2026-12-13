// What the router is, and what a view is, do not depend on where a screen is drawn: the
// browser's DOM is one host among others (a test's, a native one). So the core, the
// cache, the screen's declarations and the renderer's contract name no DOM type and no
// browser global in their code, and import nothing of dom/ or web/. The few modules
// that are the browser's own adapters are named here, each with why.
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { filesIn, localImportsOf, namesIn, src } from "./support/boundaries"

/** Names of the DOM and of the browser's globals. */
const domNames = new Set([
  "Document", "Element", "Node", "Event", "EventTarget", "Window", "document", "window", "globalThis", "navigator", "location",
])
const isDomName = (name: string) => domNames.has(name) || /^HTML\w*Element$/.test(name)

/** The browser's own adapters inside the host-free layers, and why each is one. */
const adapters = new Map([
  // The cache's Layers over the page's Web Storage (`sessionStorageOf(window)`).
  ["cache/index.ts", "Web Storage"],
  // The node predicates the DOM host and the template's DOM writing share.
  ["renderer/Nodes.ts", "DOM predicates"],
  // The template family's writing into a document, its element refs, and its
  // renderer for the DOM host (`renderer/template`'s `layer`).
  ["renderer/template/TemplateDom.ts", "template in a document"],
  ["renderer/template/Description.ts", "template element refs"],
  ["renderer/template/adapter.ts", "template renderer for the DOM host"],
  ["renderer/template/index.ts", "template renderer's Layer for the DOM host"],
  // The template family's views are typed for the DOM host, the one its renderer draws in.
  ["renderer/template/Template.ts", "template views typed for the DOM host"],
  // The renderer's entry point: its web names are the DOM host's.
  ["renderer/index.ts", "entry point"],
].map(([file, why]) => [join(src, file), why]))

const layers = ["core", "cache", "screen", "renderer"]
const files = layers.flatMap((layer) => filesIn(join(src, layer))).filter((file) => !adapters.has(file))
const outside = [join(src, "dom"), join(src, "web")]

describe("the host-free layers", () => {
  it("knows its modules and its adapters", () => {
    expect(files).toContain(join(src, "core/router/Router.ts"))
    expect(files).toContain(join(src, "renderer/view/View.ts"))
    expect(files).toContain(join(src, "screen/page/Page.ts"))
    expect(files.length).toBeGreaterThan(120)
    expect([...adapters.keys()].filter((file) => !filesIn(src).includes(file))).toEqual([])
  })

  it("name no DOM type or browser global in their code", () => {
    const said = files.flatMap((file) => [...namesIn(file)].filter(isDomName).map((name) => `${relative(src, file)}: ${name}`))
    expect(said).toEqual([])
  })

  it("import nothing of dom/ or web/", () => {
    const breaches = files.flatMap((file) =>
      localImportsOf(file)
        .filter((imported) => outside.some((dir) => imported.startsWith(dir + "/")))
        .map((imported) => `${relative(src, file)} → ${relative(src, imported)}`)
    )
    expect(breaches).toEqual([])
  })

  it("tells the DOM when it sees it, and not a key that only shares its name", () => {
    expect([...namesIn(join(src, "dom/DomView.ts"))].filter(isDomName)).toEqual(expect.arrayContaining(["Document", "Node", "Element"]))
    // Router.ts says `{ document: true }`: a key, not the global.
    expect(namesIn(join(src, "core/router/Router.ts")).has("document")).toBe(false)
  })
})
