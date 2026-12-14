// A browser without the Navigation API cannot run a client-rendered app: the generated
// entry tells the reader what to do, never the error's tag. A server-rendered page stays.
import { expect, it } from "vitest"
import { parseAst } from "vite"
import { clientModule, reloadScrollKey, unsupportedBrowser } from "../src/vite/Entries"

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
  const reload = entry.slice(entry.indexOf('"vite:beforeFullReload"'))
  expect(reload.indexOf("sessionStorage.setItem(scrolled")).toBeLessThan(reload.indexOf("return dispose()"))
  expect(entry).toContain("sessionStorage.getItem(scrolled)")
  expect(entry).toContain("mounted.then(() => scrollTo(x, y)")
  expect(entry).toContain(JSON.stringify(reloadScrollKey))
})
