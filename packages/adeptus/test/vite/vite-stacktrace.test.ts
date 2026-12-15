// A defect logged by the server entry in development points at the line of the source
// file that threw, not at the line of Vite's transformed module. Vitest installs its own
// stack formatter, so the dev server runs in a plain Node process, over the built plugin.
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const plugin = new URL("../../dist/vite.js", import.meta.url).href
const vite = new URL("../../../../node_modules/vite/dist/vite/node/index.js", import.meta.url).href

it("maps a server entry's stack trace to its source in development", async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), "adeptus-stack-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, "src"))
  await writeFile(join(root, "index.html"), "<main><!--router-view--></main><!--router-tail-->")
  // Types and imports that the transform removes or rewrites shift the generated lines.
  await writeFile(
    join(root, "src/entry.server.ts"),
    [
      'import type { IncomingMessage } from "node:http"',
      'import { join } from "node:path"',
      "type Unused = IncomingMessage",
      "interface Shape { readonly name: string }",
      'const shape: Shape = { name: join("a", "b") }',
      "export function render(): Response {",
      '  throw new Error("broken " + shape.name)',
      "}",
      "",
    ].join("\n"),
  )
  await writeFile(
    join(root, "probe.mjs"),
    `
    import { createServer } from ${JSON.stringify(vite)}
    import { routerPlugin } from ${JSON.stringify(plugin)}
    const server = await createServer({
      root: ${JSON.stringify(root)}, configFile: false, logLevel: "error", appType: "custom",
      plugins: [routerPlugin()], server: { port: 0, watch: null },
    })
    await server.listen()
    const module = await server.ssrLoadModule("/src/entry.server.ts")
    try { module.render() } catch (error) { console.log(error.stack) }
    await server.close()
  `,
  )
  const run = spawnSync(process.execPath, [join(root, "probe.mjs")], {
    encoding: "utf8",
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
  })
  expect(run.stdout, run.stderr).toMatch(/entry\.server\.ts:7:9/)
})
