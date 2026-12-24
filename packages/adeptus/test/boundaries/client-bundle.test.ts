// What only an inspector or a journal that keeps events reads travels with them (the
// devtools layer supplies both): a browser app built without one leaves out the
// router's inspection and the journal's event schemas, which a bundler can only drop
// because the framework's module-level constructions are marked pure.
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build, type Rolldown } from "vite-plus"
import { expect, it } from "vitest"

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../../src")

const entry = `
import { App, Page, start } from ${JSON.stringify(join(src, "web/index.ts"))}
const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Home") })
void start(App.define({ pages: [home] }), { root: "#view", hydrate: true })
`

/** The browser's code for an app with one page, hydrated from a server's render. */
const bundle = async (): Promise<string> => {
  const built = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === "app-entry" ? "\0app-entry" : undefined),
        load: (id) => (id === "\0app-entry" ? entry : undefined),
      },
    ],
    build: { write: false, minify: false, rollupOptions: { input: "app-entry" } },
  })
  // One build of one entry gives one output.
  const [output] = (Array.isArray(built) ? built : [built]) as ReadonlyArray<Rolldown.RolldownOutput>
  return output!.output.flatMap((chunk) => (chunk.type === "chunk" ? [chunk.code] : [])).join("\n")
}

it("leaves unused motion generators, inspection and journal schemas out of a minimal app", async () => {
  const code = await bundle()
  expect(code).toContain("Home")
  expect(code).not.toContain("@keyframes er-")
  // The router's inspection, which only an inspector supplies.
  expect(code).not.toContain("simulateInvalidate")
  // Event schemas only a journal that keeps events reads (`RouterJournal.shipped`).
  expect(code).not.toContain("HttpReadRecorded")
  expect(code).not.toContain("TransportRecorded")
}, 120_000)
