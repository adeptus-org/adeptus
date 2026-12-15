import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { expect, it, vi } from "vitest"
import { serve, type ServerEntry } from "../../src/node"
import { createWorker, type WorkerEnv } from "../../src/worker"

const shell = "<main><!--router-view--></main>"
const publicOrigin = "https://example.org"
const entry: ServerEntry = {
  apiPrefixes: ["/reports.json"],
  render: (request, template) => new Response(template.replace("<!--router-view-->", request.url)),
  async handleRequest(request) {
    if (request.method === "POST") return new Response(await request.text(), { status: 201 })
    if (new URL(request.url).pathname === "/reports.json") return Response.json("live")
  },
}

it("serves only built files, keeps the shell private and uses the public origin for documents", async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), "adeptus-serve-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const clientDir = join(root, "client")
  await mkdir(join(clientDir, "assets"), { recursive: true })
  await Promise.all([
    writeFile(join(clientDir, "index.html"), shell),
    writeFile(join(clientDir, "assets/site.js"), "loaded()"),
    writeFile(join(clientDir, "robots.txt"), "public"),
    writeFile(join(clientDir, "reports.json"), "shadowed"),
    writeFile(join(clientDir, ".env"), "private"),
    writeFile(join(root, "private.txt"), "private"),
  ])
  await symlink(join(root, "private.txt"), join(clientDir, "link.txt"))
  const dispose = vi.fn()
  const server = await serve(
    { ...entry, dispose },
    {
      clientDir: pathToFileURL(clientDir),
      port: 0,
      host: "127.0.0.1",
      origin: publicOrigin,
    },
  )
  const origin = "http://127.0.0.1:" + server.port
  expect(server.url).toBe(publicOrigin + "/")
  try {
    const page = await fetch(origin + "/about?q=1")
    expect(await page.text()).toBe("<main>https://example.org/about?q=1</main>")
    const file = await fetch(origin + "/assets/site.js?v=2")
    expect(file.headers.get("content-type")).toContain("javascript")
    expect(await file.text()).toBe("loaded()")
    // Hashed build files are kept for good; other public files are revalidated.
    expect(file.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    const robots = await fetch(origin + "/robots.txt")
    await robots.text()
    expect(robots.headers.get("cache-control")).toBe("public, no-cache")
    const etag = robots.headers.get("etag") ?? ""
    expect(etag).toMatch(/^W\/"/)
    const again = await fetch(origin + "/robots.txt", { headers: { "if-none-match": etag } })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe("")
    expect(await (await fetch(origin + "/robots.txt")).text()).toBe("public")
    expect(await (await fetch(origin + "/reports.json")).json()).toBe("live")
    for (const path of ["/assets/missing.css", "/.env", "/link.txt", "/%2e%2e%2fprivate.txt", "/api/missing"]) {
      expect((await fetch(origin + path)).status).toBe(404)
    }
    const redirect = await fetch(origin + "/%69ndex.html?a", { redirect: "manual" })
    expect(redirect.status).toBe(308)
    expect(redirect.headers.get("location")).toBe(publicOrigin + "/?a")
    const post = await fetch(origin + "/about", { method: "POST", body: "value" })
    expect(post.status).toBe(201)
    expect(await post.text()).toBe("value")
  } finally {
    await Promise.all([server.close(), server.close()])
  }
  expect(dispose).toHaveBeenCalledTimes(1)
})

it(
  "cuts responses still open at the shutdown deadline, then disposes",
  { timeout: 5_000 },
  async ({ onTestFinished }) => {
    const clientDir = await mkdtemp(join(tmpdir(), "adeptus-drain-"))
    onTestFinished(() => rm(clientDir, { recursive: true, force: true }))
    await writeFile(join(clientDir, "index.html"), shell)
    const aborted = vi.fn()
    const dispose = vi.fn()
    const started = Promise.withResolvers<void>()
    // A document that never ends until its request is aborted.
    const stuck: ServerEntry = {
      render: (request) =>
        new Promise<Response>((_, reject) => {
          started.resolve()
          request.signal.addEventListener("abort", () => {
            aborted()
            reject(new Error("aborted"))
          })
        }),
      dispose,
    }
    const server = await serve(stuck, { clientDir, port: 0, host: "127.0.0.1", shutdownTimeout: 50 })
    const pending = fetch("http://127.0.0.1:" + server.port + "/slow").catch(() => undefined)
    await started.promise
    await server.close()
    expect(aborted).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledOnce()
    await pending
  },
)

it("releases services on failed startup", async ({ onTestFinished }) => {
  const clientDir = await mkdtemp(join(tmpdir(), "adeptus-empty-"))
  onTestFinished(() => rm(clientDir, { recursive: true, force: true }))
  const dispose = vi.fn()
  await expect(serve({ ...entry, dispose }, { clientDir, port: 0 })).rejects.toThrow("index.html")
  expect(dispose).toHaveBeenCalledTimes(1)
})

it("routes Worker assets, API mounts, native forms and HEAD before releasing the body", async () => {
  const cancel = vi.fn()
  const assets = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname
    if (path === "/index.html") return new Response(shell)
    if (path === "/robots") return new Response("public")
    return new Response("missing", { status: 404 })
  })
  const worker = createWorker(
    {
      ...entry,
      render: (request, template) =>
        request.method === "HEAD"
          ? new Response(new ReadableStream({ cancel }), { status: 202, headers: { "x-page": "test" } })
          : entry.render(request, template),
    },
    { apiPrefixes: ["/nested/data"], indexRedirect: "/app" },
  )
  const send = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(publicOrigin + path, init), { ASSETS: { fetch: assets } }, { waitUntil: vi.fn() })
  expect(await (await send("/reports.json")).json()).toBe("live")
  expect((await send("/nested/data/missing")).status).toBe(404)
  expect((await send("/form", { method: "POST", body: "action" })).status).toBe(201)
  expect((await send("/index.html")).headers.get("location")).toBe(publicOrigin + "/app")
  expect(assets).not.toHaveBeenCalled()
  expect(await (await send("/robots")).text()).toBe("public")
  expect(await (await send("/about")).text()).toBe("<main>https://example.org/about</main>")
  const head = await send("/", { method: "HEAD", headers: { "if-none-match": "abc" } })
  expect(head.status).toBe(202)
  expect(head.headers.get("x-page")).toBe("test")
  expect(head.body).toBeNull()
  expect(cancel).toHaveBeenCalledTimes(1)
  const [template] = assets.mock.calls.at(-1)!
  expect(template.url).toBe(publicOrigin + "/index.html")
  expect(template.method).toBe("GET")
  expect(template.headers.has("if-none-match")).toBe(false)
})

it("keeps Worker bindings and disposers scoped to each response until completion or cancellation", async () => {
  const tasks: Promise<unknown>[] = []
  const ctx = {
    waitUntil: (task: Promise<unknown>) => {
      tasks.push(task)
    },
  }
  const releases: string[] = []
  const worker = createWorker((env: WorkerEnv & { name: string }) => ({
    render: () => new Response(env.name),
    dispose: () => {
      releases.push(env.name)
    },
  }))
  const request = (name: string) =>
    worker.fetch(
      new Request(publicOrigin),
      {
        ASSETS: { fetch: async () => new Response(shell) },
        name,
      },
      ctx,
    )
  const [first, second] = await Promise.all([request("first"), request("second")])
  expect(releases).toEqual([])
  expect(await second.text()).toBe("second")
  await first.body?.cancel()
  await Promise.all(tasks)
  expect(releases.sort()).toEqual(["first", "second"])
})
