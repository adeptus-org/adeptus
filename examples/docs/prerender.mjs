import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { pagePaths, render } from "./.vp/ssr/entry.server.js"

const shell = await readFile("dist/index.html", "utf8")
for (const pathname of [...pagePaths, "/404.html"]) {
  const response = await render(new Request(new URL(pathname, "http://prerender.local")), shell)
  const html = await response.text()
  const missing = pathname === "/404.html"
  if (response.status !== (missing ? 404 : 200) || !html.includes("<h1")) {
    throw new Error(`Rendering ${pathname} did not produce a documentation page (HTTP ${response.status})`)
  }
  const file = missing ? "dist/404.html" : join("dist", pathname, "index.html")
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, html)
}
console.log(`Generated ${pagePaths.length} documentation pages and 404.html`)
