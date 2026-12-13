import { createServerEntry } from "@adeptus/core/server"
import { createWorker } from "@adeptus/core/worker"
import { app } from "./src/app"

export default createWorker(createServerEntry(app, { scriptNonce: import.meta.env.PROD }))
