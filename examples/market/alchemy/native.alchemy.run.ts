import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"
import Native, { database } from "./native.ts"

export default Alchemy.Stack(
  "AdeptusNative",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    yield* database
    const site = yield* Native
    return { url: site.url }
  }),
)
