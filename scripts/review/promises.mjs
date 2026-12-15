import { chromium, firefox, webkit } from "playwright"
import { createServer } from "vite"
import { test } from "node:test"
import assert from "node:assert/strict"
test("backend.reload handles promise rejections when another listener cancels the reload", async () => {
  const server = await createServer({
    cacheDir: "node_modules/.vite-review-promises",
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "error",
    plugins: [
      {
        name: "review-promise",
        configureServer(s) {
          s.middlewares.use("/review-promise", (_req, res) => {
            res.setHeader("content-type", "text/html")
            res.end('<script type="module" src="/review-backend.js"></script>')
          })
        },
        resolveId(id) {
          return id === "/review-backend.js" ? id : null
        },
        load(id) {
          return id === "/review-backend.js"
            ? `import { Effect } from "effect";
    import * as N from "@adeptus/core/navigation";
    const backend = await Effect.runPromise(Effect.provide(N.Navigation, N.layerBrowser()));
    window.rejections=[];
    addEventListener("unhandledrejection",e=>{e.preventDefault();window.rejections.push(e.reason.name)});
    navigation.addEventListener("navigate",e=>{if(e.navigationType==="reload")e.preventDefault()});
    window.tryReload=()=>backend.reload({});`
            : null
        },
      },
    ],
  })
  await server.listen()
  const browser = await { chromium, firefox, webkit }[process.env.ENGINE ?? "chromium"].launch()
  try {
    const page = await browser.newPage()
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port + "/review-promise")
    await page.waitForFunction(() => !!window.tryReload)
    await page.evaluate(() => window.tryReload())
    await page.waitForTimeout(150)
    assert.deepEqual(await page.evaluate(() => window.rejections), [])
  } finally {
    await browser.close()
    await server.close()
  }
})
