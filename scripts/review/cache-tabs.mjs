import { chromium } from "playwright"
import { createServer } from "vite"
import assert from "node:assert/strict"

// Each tab runs the unchanged Store over its own real window.localStorage adapter.
// Hold the first version read *after* the synchronous storage access and before
// its return to Store, so both tabs are guaranteed to have read zero.
const testModule = `
import { Effect, Schema } from "effect"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Layer } from "effect"
export const write = async (value) => {
  const original = Storage.prototype.getItem;
  let armed = true;
  Storage.prototype.getItem = function(key) {
    const captured = original.call(this, key);
    if (armed && key === "adeptus-v2:0::version:shared") {
      armed = false;
      const wait = new XMLHttpRequest();
      wait.open("GET", "/review-barrier", false);
      wait.send();
      if (wait.status !== 200) throw new Error("The two tab reads did not overlap");
    }
    return captured;
  };
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const cache = yield* Store.Store;
      yield* cache.read("shared", { staleMillis: 60_000, force: true, load: Effect.succeed(value), schema: Schema.String });
      return yield* cache.version("shared");
    }).pipe(Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.localStorage))))));
  } finally { Storage.prototype.getItem = original; }
};
export const current = (seen) => Effect.runPromise(Effect.gen(function* () {
  const cache = yield* Store.Store;
  // A token is current while it is the key's version.
  const version = yield* cache.version("shared");
  return { version, current: seen.map((token) => token === version) };
}).pipe(Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.localStorage))))));
`
const waiters = []
const server = await createServer({
  cacheDir: "node_modules/.vite-review-tabs",
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "review-cache-two-tabs",
      resolveId(id) {
        if (id === "/review-cache-client.js") return "\0review-cache-client"
      },
      load(id) {
        if (id === "\0review-cache-client") return testModule
      },
      configureServer(server) {
        server.middlewares.use("/review-page", (_req, res) => {
          res.setHeader("Content-Type", "text/html")
          res.end("<!doctype html><title>Storage review</title>")
        })
        server.middlewares.use("/review-barrier", (_req, res) => {
          waiters.push(res)
          if (waiters.length === 2) waiters.forEach((reply) => reply.end("read both"))
          else
            setTimeout(() => {
              if (!res.writableEnded) {
                res.statusCode = 503
                res.end("timeout")
              }
            }, 3000).unref()
        })
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launch({ args: ["--process-per-tab"] })
try {
  const { port } = server.httpServer.address()
  const ctx = await browser.newContext()
  const pages = await Promise.all([ctx.newPage(), ctx.newPage()])
  await Promise.all(pages.map((p) => p.goto(`http://127.0.0.1:${port}/review-page`)))
  await Promise.all(
    pages.map((p) =>
      p.evaluate(async () => {
        window.cacheReview = await import("/review-cache-client.js")
      }),
    ),
  )
  const versions = await Promise.all(pages.map((p, i) => p.evaluate((v) => window.cacheReview.write(v), i ? "B" : "A")))
  const result = await pages[0].evaluate((seen) => window.cacheReview.current(seen), versions)
  assert.equal(waiters.length, 2, "the browser must execute both reads")
  console.log("actual browser result", { versions, ...result })
  // Adapted to the fix: versions are tokens per write. Both tabs read the same old
  // version and still wrote distinct tokens; only the last written is current.
  assert.notEqual(versions[0], versions[1], "both writes need distinct revisions")
  assert.equal(
    result.current.filter(Boolean).length,
    1,
    "the snapshot of the overwritten write must no longer be current",
  )
} finally {
  await browser.close()
  await server.close()
}
