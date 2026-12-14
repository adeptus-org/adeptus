import { createWorker } from "@adeptus/core/worker"
import * as entry from "./src/.adeptus/entry.server"

export default createWorker(entry)
