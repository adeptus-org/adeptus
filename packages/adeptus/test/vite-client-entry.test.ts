// A browser without the Navigation API cannot run a client-rendered app: the generated
// entry tells the reader what to do, never the error's tag. A server-rendered page stays.
import { expect, it } from "vitest"
import { clientModule, unsupportedBrowser } from "../src/vite/Entries"

it("tells a reader of a client-rendered app to update the browser", () => {
  const spa = clientModule(false, false)
  expect(spa).toContain("view.textContent = unsupported ? " + JSON.stringify(unsupportedBrowser))
  expect(spa).toContain("if (unsupported && false) return")
  expect(unsupportedBrowser).not.toMatch(/NavigationUnsupported|Navigation API/)
})

it("leaves a server-rendered page as it is", () => {
  expect(clientModule(true, false)).toContain("if (unsupported && true) return")
})
