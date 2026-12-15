// The production hosts (Node, Workers, Fetch) and the server read requests with the
// transport adapters of src/host: none of them loads the Vite plugin's modules.
import { join, relative } from "node:path"
import { expect, it } from "vitest"
import { filesIn, localDependenciesOf, src } from "../support/boundaries"

it("keeps the Vite plugin out of the production hosts and the server", () => {
  const hosts = ["node", "worker", "server", "host"].flatMap((dir) => filesIn(join(src, dir)))
  const intoVite = hosts.flatMap((file) =>
    localDependenciesOf(file)
      .filter((dependency) => relative(src, dependency).startsWith("vite/"))
      .map((dependency) => relative(src, file) + " -> " + relative(src, dependency)),
  )
  expect(intoVite).toEqual([])
})
