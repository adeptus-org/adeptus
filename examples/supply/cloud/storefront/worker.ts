import { Option } from "effect"
import { createWorker, type WorkerEnv } from "@adeptus/core/worker"
import { proxyApi } from "../../src/server/proxy.ts"
import { storefront } from "../../src/server/storefront.ts"

interface StorefrontEnv extends WorkerEnv {
  /** The inventory API Worker. Its public reads are fetched by browsers directly. */
  readonly API_ORIGIN: string
}

// The platform hands the environment to each request: the entry is built from it there.
export default createWorker<StorefrontEnv>((env) =>
  storefront({
    apiOrigin: Option.some(new URL(env.API_ORIGIN).origin),
    api: (request) => proxyApi(request, env.API_ORIGIN),
    asset: (path, request) => env.ASSETS.fetch(new Request(new URL(path, request.url), { signal: request.signal })),
  }),
)
