// A static build can write the sitemap of its pages and a robots.txt that points to it,
// keeping a robots.txt the app ships itself.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Option } from "effect"
import { afterEach, expect, it } from "vitest"
import { prerender } from "../../src/vite/Prerender"
import { robotsOf, siteOrigin, sitemapOf } from "../../src/vite/Sitemap"

const roots: Array<string> = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it("lists every page at its public address", () => {
  expect(sitemapOf("https://trails.test", ["/", "/trails/Calima & co"])).toBe(
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      "  <url><loc>https://trails.test/</loc></url>\n" +
      "  <url><loc>https://trails.test/trails/Calima%20&amp;%20co</loc></url>\n" +
      "</urlset>\n",
  )
  expect(robotsOf("https://trails.test")).toContain("Sitemap: https://trails.test/sitemap.xml")
  expect(siteOrigin({ origin: "https://trails.test/" })).toBe("https://trails.test")
  expect(() => siteOrigin({ origin: "https://trails.test/docs" })).toThrow(/public origin/)
  expect(() => siteOrigin({ origin: "trails.test" })).toThrow(/public origin/)
})

it("writes them beside the prerendered pages and keeps the app's own robots.txt", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adeptus-sitemap-")))
  roots.push(root)
  const client = join(root, "client")
  mkdirSync(client)
  writeFileSync(
    join(client, "index.html"),
    "<html><body><main><!--router-view--></main><!--router-tail--></body></html>",
  )
  const page = (screen: string) =>
    `<html><body><script type="application/json" id="router-state">${JSON.stringify({ identity: "", rendered: true, screen, pending: [] })}</script></body></html>`
  const entry = join(root, "entry.server.mjs")
  writeFileSync(
    entry,
    `export const render = (request) => new URL(request.url).pathname === "/404.html"
    ? new Response(${JSON.stringify(page("NotFound"))}, { status: 404, headers: { "cache-control": "public" } })
    : new Response(${JSON.stringify(page("Ready"))}, { headers: { "cache-control": "public" } })`,
  )
  await prerender(client, entry, ["/", "/about"], false, Option.some("https://site.test"))
  expect(readFileSync(join(client, "sitemap.xml"), "utf8")).toContain("<loc>https://site.test/about</loc>")
  expect(readFileSync(join(client, "robots.txt"), "utf8")).toContain("Sitemap: https://site.test/sitemap.xml")

  const own = join(root, "own")
  mkdirSync(own)
  writeFileSync(join(own, "index.html"), readFileSync(join(client, "index.html"), "utf8"))
  writeFileSync(join(own, "robots.txt"), "User-agent: *\nDisallow: /\n")
  await prerender(own, entry, ["/"], false, Option.some("https://site.test"))
  expect(readFileSync(join(own, "robots.txt"), "utf8")).toBe("User-agent: *\nDisallow: /\n")
})

it("stops at a page that answered an error, and says its status", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adeptus-prerender-")))
  roots.push(root)
  writeFileSync(join(root, "index.html"), "<html></html>")
  const entry = join(root, "entry.server.mjs")
  writeFileSync(
    entry,
    `export const render = () => new Response("", { status: 500, headers: { "cache-control": "private, no-store" } })`,
  )
  await expect(prerender(root, entry, ["/"], false, Option.none())).rejects.toThrow("Cannot publish / (HTTP 500)")
})
