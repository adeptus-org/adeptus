// A project with no index.html of its own builds from the one the plugin generates.
// Vite names that entry with path.resolve(root, "index.html"): the platform's
// separators, backslashes on Windows, where every other module id has forward slashes.
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { normalizePath, type Plugin } from "vite"
import { afterEach, expect, it } from "vitest"
import { adeptus } from "../../src/vite/index"

const folders: Array<string> = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

const emptyProject = async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "adeptus-generated-index-")))
  folders.push(root)
  await mkdir(join(root, "src"))
  return root
}

const pluginOf = (options: Parameters<typeof adeptus>[0]): Plugin => {
  const found = adeptus(options)
    .flat()
    .find((one): one is Plugin => typeof one === "object" && one !== null && "name" in one && one.name === "adeptus")
  if (!found) throw new Error("The adeptus plugin is missing")
  return found
}

// The hooks are called as Vite calls them: with the environment the module is for.
type Hook = (this: { environment: { name: string } }, ...args: Array<unknown>) => unknown
const hook = (plugin: Plugin, name: "config" | "resolveId" | "load"): Hook => {
  const value = plugin[name]
  const handler = typeof value === "object" && value !== null && "handler" in value ? value.handler : value
  if (typeof handler !== "function") throw new Error("The adeptus plugin has no " + name + " hook")
  // Vite's hook types differ per hook; each is called below with what Vite passes it.
  return handler as Hook
}

it("builds from the generated index.html at the entry path Vite gives the build", async () => {
  const root = await emptyProject()
  const plugin = pluginOf({ output: "spa" })
  const client = { environment: { name: "client" } }
  hook(plugin, "config").call(client, { root }, { command: "build", isPreview: false, mode: "production" })
  // Vite's default build input, as resolveRolldownOptions makes it.
  const entry = resolve(root, "index.html")
  const resolved = hook(plugin, "resolveId").call(client, entry)
  // The id Vite would give a file on disk: forward slashes on every platform.
  expect(resolved).toBe(normalizePath(entry))
  expect(hook(plugin, "load").call(client, resolved)).toContain("<!--router-view-->")
  expect(hook(plugin, "load").call(client, entry)).toContain("<!--router-view-->")
})

it("claims no index.html but the one at the project's root", async () => {
  const root = await emptyProject()
  const plugin = pluginOf({ output: "spa" })
  const client = { environment: { name: "client" } }
  hook(plugin, "config").call(client, { root }, { command: "build", isPreview: false, mode: "production" })
  expect(hook(plugin, "resolveId").call(client, resolve(root, "elsewhere", "index.html"))).toBeUndefined()
  expect(hook(plugin, "load").call(client, resolve(root, "elsewhere", "index.html"))).toBeUndefined()
})
