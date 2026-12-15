// The plugin imports the devtools bridge with Node, in the Vite process: the server
// environment's runner may be another runtime (workerd) that cannot hand it back.
import { expect, it } from "vitest"
import { bridgeModule, loadBridge } from "../../src/vite/DevtoolsBridge"

it("imports the installed bridge and checks what it exports", async () => {
  expect((await loadBridge()).attachDevtoolsBridge).toBeTypeOf("function")
  expect(() => bridgeModule({})).toThrow()
})
