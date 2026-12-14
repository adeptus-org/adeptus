import { createWorker } from "@adeptus/core/worker"
import * as entry from "../src/entry.server"

export default createWorker(entry, {
  apiPrefixes: ["/public-demo/_data"],
  indexRedirect: "/public-demo/",
})
