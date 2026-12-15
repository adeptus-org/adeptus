// A mount says its own prefix, so the host learns it from the entry instead of the Vite
// config, and several mounts combine into one entry export.
import { expect, it } from "vitest"
import { mount, mounts } from "../../src/server/http"
import { targetFor } from "../../src/host/Dispatch"

const api = (name: string, released: Array<string>) => ({
  handler: async () => new Response(name),
  dispose: async () => void released.push(name),
})

it("tells its prefix, and several mounts answer and release as one", async () => {
  const released: Array<string> = []
  const lab = mount("/lab-api", api("lab", released))
  expect(lab.apiPrefixes).toEqual(["/lab-api"])
  const both = mounts(lab, mount("/_data", api("data", released)))
  expect(both.apiPrefixes).toEqual(["/lab-api", "/_data"])
  expect(await both.handleRequest(new Request("https://app.test/_data/x"))?.then((response) => response.text())).toBe(
    "data",
  )
  expect(await both.handleRequest(new Request("https://app.test/lab-api/y"))?.then((response) => response.text())).toBe(
    "lab",
  )
  expect(both.handleRequest(new Request("https://app.test/docs"))).toBeUndefined()
  await both.dispose()
  expect(released.toSorted()).toEqual(["data", "lab"])
  // The host reads the entry's prefixes: a document request there is the API's.
  expect(targetFor(new URL("https://app.test/lab-api/z"), "GET", "text/html", {}, lab)).toBe("endpoint")
})
