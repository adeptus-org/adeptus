// What the router is, and what a view is, do not depend on where a screen is drawn: the
// browser's DOM is one host among others (a test's, a native one). So the core, the
// cache, the screen's declarations and the renderer's contract name no DOM type and no
// browser global in their code, and import nothing of dom/ or web/. The few modules
// that are the browser's own adapters are named here, each with why.
import { join, relative, sep } from "node:path"
import { describe, expect, it } from "vitest"
import { filesIn, localDependenciesOf, localImportsOf, namesIn, src } from "../support/boundaries"

/** Names of the DOM and of the browser's globals. */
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
  "navigator",
  "location",
])
const isDomName = (name: string) => domNames.has(name) || /^HTML\w*Element$/.test(name)

/** The browser's own adapters inside the host-free layers, and why each is one. */
const adapters = new Map(
  [
    // The cache's Layers over the page's Web Storage (`sessionStorageOf(window)`).
    ["cache/index.ts", "Web Storage"],
    ["cache/storage/IndexedDB.ts", "IndexedDB transactions"],
    // A query's Effect HTTP calls over the runtime's own `fetch` when no layer gives one.
    ["core/query/HttpClient.ts", "the runtime's fetch"],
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
    // What an inspector is told of a template's mount in a document.
    ["renderer/template/MountInspection.ts", "template mounts as an inspector sees them"],
    // The DOM host's view tools and renderer service: the contract dom/ adapts to.
    ["renderer/view/DomHost.ts", "the DOM host's view contract"],
    // The renderer's entry point: its web names are the DOM host's.
    ["renderer/index.ts", "entry point"],
  ].map(([file, why]) => [join(src, file), why]),
)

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
    const said = files.flatMap((file) =>
      [...namesIn(file)].filter(isDomName).map((name) => `${relative(src, file)}: ${name}`),
    )
    expect(said).toEqual([])
  })

  it("import nothing of dom/ or web/", () => {
    const breaches = files.flatMap((file) =>
      localImportsOf(file)
        .filter((imported) => outside.some((dir) => imported.startsWith(dir + sep)))
        .map((imported) => `${relative(src, file)} → ${relative(src, imported)}`),
    )
    expect(breaches).toEqual([])
  })

  it("tells the DOM when it sees it, and not a key that only shares its name", () => {
    expect([...namesIn(join(src, "renderer/view/DomHost.ts"))].filter(isDomName)).toEqual(
      expect.arrayContaining(["Document", "Node", "Element"]),
    )
    // Router.ts says `{ document: true }`: a key, not the global.
    expect(namesIn(join(src, "core/router/Router.ts")).has("document")).toBe(false)
  })
})

// The renderer is what dom/ adapts to the browser: dom/ and web/ depend on it, never
// the other way. Only the package's entry points for the renderer gather the browser's
// adapters beside it, for apps to import from one place.
const rendererEntries = new Set(["renderer/index.ts", "renderer/template/index.ts"].map((file) => join(src, file)))

describe("the renderer", () => {
  it("depends on nothing of dom/ or web/, adapters included, outside its entry points", () => {
    const breaches = filesIn(join(src, "renderer"))
      .filter((file) => !rendererEntries.has(file))
      .flatMap((file) =>
        localDependenciesOf(file)
          .filter((imported) => outside.some((dir) => imported.startsWith(dir + sep)))
          .map((imported) => `${relative(src, file)} → ${relative(src, imported)}`),
      )
    expect(breaches).toEqual([])
  })

  it("reconciles with no inspection code of its own: an inspector observes a mount from outside", () => {
    // Written with forward slashes on every platform, as the expectations are.
    const reconciler = localDependenciesOf(join(src, "renderer/template/TemplateDom.ts")).map((file) =>
      relative(src, file).split(sep).join("/"),
    )
    expect(reconciler).toContain("renderer/template/MountInspection.ts")
    expect(reconciler.filter((file) => /\/(Inspect|Inspection|InspectMount)\.ts$/.test(file))).toEqual([])
  })

  it("is not depended on by dom/ through the entry points that gather dom/'s adapters", () => {
    const through = filesIn(join(src, "dom")).flatMap((file) =>
      localDependenciesOf(file)
        .filter((imported) => rendererEntries.has(imported))
        .map((imported) => `${relative(src, file)} → ${relative(src, imported)}`),
    )
    expect(through).toEqual([])
  })
})
