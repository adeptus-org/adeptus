import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServer, preview, resolveConfig } from "vite"
import { expect, it, vi } from "vitest"
import { entryHost } from "../../src/vite/EntryHost"
import { adeptus, routerPlugin, startSsr, type RouterPluginOptions } from "../../src/vite"
import { dispatch } from "../../src/node"

const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "adeptus-http-"))
  await Promise.all(
    ["src", "public/api", "dist/server", "dist/client/api", "public/live", "dist/client/live"].map((dir) =>
      mkdir(join(root, dir), { recursive: true }),
    ),
  )
  const source = `
    import { appendFile } from "node:fs/promises"
    export const apiPrefixes = ["/live"]
    export const dispose = () => appendFile(${JSON.stringify(join(root, "closed"))}, "closed")
    export function handleRequest(request) {
      const { pathname } = new URL(request.url)
      if (pathname.endsWith("/file.pdf") || pathname.endsWith("/download")) {
        return new Response("%PDF-1.7", { headers: { "content-type": "application/pdf", "content-disposition": "attachment" } })
      }
      if (pathname.endsWith("/city.json")) return Response.json("zurich")
      if (request.method === "POST") return new Response("saved")
    }
    export const render = (_, template) => new Response("rendered " + template)
  `
  await Promise.all([
    writeFile(join(root, "src/entry.server.ts"), source),
    writeFile(join(root, "dist/server/entry.server.mjs"), source),
    ...["index.html", "dist/client/index.html"].map((file) => writeFile(join(root, file), "<main>shell</main>")),
    ...["public/logo.pdf", "dist/client/logo.pdf"].map((file) => writeFile(join(root, file), "static")),
    ...["public/live/file.pdf", "dist/client/live/file.pdf", "public/api/file.pdf", "dist/client/api/file.pdf"].map(
      (file) => writeFile(join(root, file), "shadowed"),
    ),
  ])
  return root
}

const serve = async (root: string, mode: "dev" | "preview" | "node", options: RouterPluginOptions = {}) => {
  if (mode === "node") {
    const server = await startSsr({ root, port: 0, host: "127.0.0.1" })
    return { origin: "http://127.0.0.1:" + server.port, close: server.close }
  }
  const listen = { host: "127.0.0.1", port: 0 }
  const config = {
    root,
    configFile: false,
    logLevel: "error",
    server: { ...listen, watch: null },
    preview: listen,
    build: { outDir: "dist/client" },
    plugins: [routerPlugin({ ...options, previewServerEntry: "dist/server/entry.server.mjs" })],
  } satisfies Parameters<typeof createServer>[0]
  const server = mode === "dev" ? await (await createServer(config)).listen() : await preview(config)
  const address = server.httpServer?.address()
  if (!address || typeof address === "string") throw new TypeError("Expected an HTTP socket")
  return { origin: "http://127.0.0.1:" + address.port, close: () => server.close() }
}

it.for(["dev", "preview", "node"] as const)(
  "serves APIs, documents and assets separately in %s",
  async (mode, { onTestFinished }) => {
    const root = await fixture()
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const { origin, close } = await serve(root, mode)
    try {
      for (const accept of ["text/html", "application/pdf"]) {
        const custom = await fetch(origin + "/live/file.pdf", { headers: { accept } })
        expect(await custom.text()).toBe("%PDF-1.7")
      }
      expect((await fetch(origin + "/live/missing", { headers: { accept: "text/event-stream" } })).status).toBe(404)
      for (const endpoint of ["/api/file.pdf", "/api/download"]) {
        const pdf = await fetch(origin + endpoint, { headers: { accept: "application/pdf" } })
        expect(pdf.headers.get("content-type")).toBe("application/pdf")
        expect(pdf.headers.get("content-disposition")).toBe("attachment")
        expect(await pdf.text()).toBe("%PDF-1.7")
      }
      const head = await fetch(origin + "/api/file.pdf", { method: "HEAD" })
      expect(head.headers.get("content-type")).toBe("application/pdf")
      expect(await head.text()).toBe("")
      const data = await fetch(origin + "/_data/city.json", { headers: { accept: "application/json" } })
      expect(await data.json()).toBe("zurich")
      for (const path of ["/api", "/api/missing", "/_data/missing.json"]) {
        const missed = await fetch(origin + path, { headers: { accept: "text/html" } })
        expect(missed.status).toBe(404)
        expect(await missed.text()).toBe("")
      }
      expect(await (await fetch(origin + "/apiary")).text()).toContain("rendered")
      expect(await (await fetch(origin + "/logo.pdf")).text()).toBe("static")
      // A page whose last segment has a dot is still a page; a file of that name wins.
      const html = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" }
      expect(await (await fetch(origin + "/docs/v1.2", { headers: html })).text()).toContain("rendered")
      expect(await (await fetch(origin + "/logo.pdf", { headers: html })).text()).toBe("static")
      expect(
        await (await fetch(origin + "/missing.png", { headers: { accept: "image/png,*/*;q=0.8" } })).text(),
      ).not.toContain("rendered")
      expect(await (await fetch(origin + "/edit", { method: "POST" })).text()).toBe("saved")
    } finally {
      await close()
    }
    expect(await readFile(join(root, "closed"), "utf8")).toBe("closed")
  },
)

it("can leave documents to Vite's SPA fallback while mounting a nested API and page actions", async ({
  onTestFinished,
}) => {
  const root = await fixture()
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const { origin, close } = await serve(root, "dev", { apiPrefixes: ["/market/_data/"], ssr: false })
  try {
    const api = await fetch(origin + "/market/_data/file.pdf", { headers: { accept: "application/pdf" } })
    expect(await api.text()).toBe("%PDF-1.7")
    expect((await fetch(origin + "/market/_data")).status).toBe(404)
    expect(await (await fetch(origin + "/edit", { method: "POST" })).text()).toBe("saved")
    const page = await (await fetch(origin + "/api/page", { headers: { accept: "text/html" } })).text()
    expect(page).toContain("<main>shell</main>")
    expect(page).not.toContain("rendered")
  } finally {
    await close()
  }
})

it("serves declared API routes before the generated SPA fallback, even with a wildcard Accept", async ({
  onTestFinished,
}) => {
  const root = await fixture()
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await rm(join(root, "index.html"))
  await writeFile(join(root, "src/entry.client.ts"), "")
  await writeFile(
    join(root, "src/entry.server.ts"),
    `
    export const apiPrefixes = ["/reports"]
    export const handleRequest = req => new URL(req.url).pathname.endsWith("missing") ? undefined : Response.json("data")
    export const render = () => new Response("ssr")
  `,
  )
  const vite = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, watch: null },
    plugins: [adeptus({ spaDev: true })],
  })
  try {
    await vite.listen()
    const base = vite.resolvedUrls!.local[0]
    expect(await (await fetch(base + "reports")).json()).toBe("data")
    expect(await (await fetch(base + "api/data")).json()).toBe("data")
    expect((await fetch(base + "reports/missing")).status).toBe(404)
    expect(await (await fetch(base + "profile")).text()).toContain("<!--router-view-->")
  } finally {
    await vite.close()
  }
})

it("fails a Cloudflare build without the provider instead of shipping an unrendered shell", async () => {
  // @ts-expect-error A static site has no Worker: refused when typed, and at runtime when not.
  expect(() => adeptus({ adapter: "cloudflare", output: "static" })).toThrow(/requires server output/)
  await expect(
    resolveConfig(
      {
        configFile: false,
        plugins: [adeptus({ adapter: "cloudflare" })],
      },
      "build",
    ),
  ).rejects.toThrow(/needs a Worker environment/)
})

it("can handle a download without an Accept header or an HTML shell", async () => {
  const template = vi.fn(async () => "html")
  const render = vi.fn(() => new Response("ssr"))
  const response = await dispatch(
    new Request("http://app.test/api/file.pdf"),
    { render, handleRequest: () => new Response("pdf") },
    template,
  )
  expect(await response.text()).toBe("pdf")
  expect(template).not.toHaveBeenCalled()
  expect(render).not.toHaveBeenCalled()
})

it("shares an import between overlapping requests, reports a disposer that fails, and refuses requests once closed", async () => {
  const broken = new Error("pool would not close")
  const report = vi.fn()
  let imports = 0
  const gate = Promise.withResolvers<void>()
  const host = entryHost(async () => {
    imports++
    await gate.promise
    return { render: () => new Response("ssr"), dispose: () => Promise.reject(broken) }
  }, report)
  const seen: Array<unknown> = []
  const both = Promise.all([
    host.use(async (entry) => {
      seen.push(entry.dispose)
    }),
    host.use(async (entry) => {
      seen.push(entry.dispose)
    }),
  ])
  gate.resolve()
  await both
  expect(imports).toBe(1)
  expect(seen[0]).toBe(seen[1])
  await host.close()
  expect(report).toHaveBeenCalledWith(broken)
  await expect(host.use(async () => {})).rejects.toThrow("Server entry has closed")
})

it("holds replaced services until the last stream closes, including during shutdown", async () => {
  const first = vi.fn()
  const last = vi.fn()
  const report = vi.fn()
  const render = () => new Response("ssr")
  let entry = { render, dispose: first }
  const host = entryHost(async () => entry, report)
  const running = Promise.withResolvers<void>()
  const stream = Promise.withResolvers<void>()
  const read = host.use(() => {
    running.resolve()
    return stream.promise
  })
  await running.promise
  entry = { render, dispose: last }
  await host.use(async () => {})
  entry = { render: () => new Response("updated"), dispose: last }
  await host.use(async () => {})
  const closing = host.close()
  expect(first).not.toHaveBeenCalled()
  expect(last).not.toHaveBeenCalled()
  stream.resolve()
  await Promise.all([read, closing, host.close()])
  expect(first).toHaveBeenCalledTimes(1)
  expect(last).toHaveBeenCalledTimes(1)
  expect(report).not.toHaveBeenCalled()
})

it("releases each Vite dev runtime exactly once across an SSR module reload", async ({ onTestFinished }) => {
  const root = await fixture()
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    plugins: [routerPlugin()],
    server: { host: "127.0.0.1", port: 0, watch: null },
  })
  try {
    await server.listen()
    const origin = server.resolvedUrls?.local[0]
    if (!origin) throw new Error("Missing test URL")
    const path = join(root, "src/entry.server.ts")
    const pdf = async () => (await fetch(new URL("/api/download", origin))).text()
    expect(await pdf()).toBe("%PDF-1.7")
    await writeFile(path, (await readFile(path, "utf8")).replace("%PDF-1.7", "%PDF-2.0"))
    server.environments.ssr.moduleGraph.invalidateAll()
    expect(await pdf()).toBe("%PDF-2.0")
    expect(await pdf()).toBe("%PDF-2.0")
  } finally {
    await server.close()
  }
  expect(await readFile(join(root, "closed"), "utf8")).toBe("closedclosed")
})
