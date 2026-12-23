// A browser without the Navigation API cannot run a client-rendered app: the generated
// entry tells the reader what to do, never the error's tag. A server-rendered page stays.
import { expect, it } from "vitest"
import { parseAst, resolveConfig } from "vite"
import { adeptus } from "../../src/vite/index"
import { clientModule, reloadScrollKey, unsupportedBrowser } from "../../src/vite/Entries"

it("tells a reader of a client-rendered app to update the browser", () => {
  const spa = clientModule(false, false)
  expect(spa).toContain("view.textContent = unsupported ? " + JSON.stringify(unsupportedBrowser))
  expect(spa).toContain("if (unsupported && false) return")
  expect(unsupportedBrowser).not.toMatch(/NavigationUnsupported|Navigation API/)
})

it("leaves a server-rendered page as it is", () => {
  expect(clientModule(true, false)).toContain("if (unsupported && true) return")
})

it("keeps the reader's scroll position through a development reload", () => {
  const entry = clientModule(true, true)
  // The generated module parses: the scroll is kept before the app empties #view.
  expect(() => parseAst(entry)).not.toThrow()
  const leave = entry.slice(entry.indexOf("const leave = "))
  expect(leave.indexOf("sessionStorage.setItem(scrolled")).toBeLessThan(leave.indexOf("return dispose()"))
  expect(entry.slice(entry.indexOf('"vite:beforeFullReload"'))).toContain("return leave()")
  expect(entry).toContain("sessionStorage.getItem(scrolled)")
  expect(entry).toContain("mounted.then(() => scrollTo(x, y)")
  expect(entry).toContain(JSON.stringify(reloadScrollKey))
})

it("accepts an edit of the app's modules and reloads only when its routes changed", () => {
  const entry = clientModule(true, false)
  const accepted = entry.slice(entry.indexOf('import.meta.hot.accept("/src/app.ts"'))
  expect(accepted).toContain("app.replace(nextApp)")
  expect(accepted).toContain('if (answer === "reload") leave().then(() => location.reload())')
})

it("bundles every framework module the entry imports before the first page opens", async () => {
  const { optimizeDeps } = await resolveConfig({ configFile: false, plugins: [adeptus({ devtools: true })] }, "serve")
  const imported = Array.from(clientModule(true, true).matchAll(/from "(@adeptus\/[^"]+)"/g), ([, name]) => name)
  expect(imported).toContain("@adeptus/core/web/advanced")
  expect(optimizeDeps.include).toEqual(expect.arrayContaining(imported))
})
