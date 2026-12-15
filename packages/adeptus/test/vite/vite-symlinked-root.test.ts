// A project reached through a symlink (macOS's temporary folders are under /var, which
// is /private/var) is configured at one path, and Vite resolves its files to the other.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { normalizePath, type Plugin } from "vite"
import { afterEach, expect, it } from "vitest"
import { adeptus } from "../../src/vite/index"
import { generatedEntry } from "../../src/vite/Sync"

const folders: Array<string> = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

const linkedProject = async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "adeptus-linked-")))
  folders.push(folder)
  const real = join(folder, "real")
  await mkdir(join(real, "src"), { recursive: true })
  await writeFile(
    join(real, "index.html"),
    "<html><body><div id=view><!--router-view--></div><!--router-tail--></body></html>",
  )
  const link = join(folder, "link")
  // A junction on Windows: a directory link that needs no privilege to make.
  await symlink(real, link, process.platform === "win32" ? "junction" : "dir")
  return { real, link }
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
const hook = (plugin: Plugin, name: "config" | "transform"): Hook => {
  const value = plugin[name]
  const handler = typeof value === "object" && value !== null && "handler" in value ? value.handler : value
  if (typeof handler !== "function") throw new Error("The adeptus plugin has no " + name + " hook")
  // Vite's hook types differ per hook; both are called below with what Vite passes them.
  return handler as Hook
}

it("answers a dev form with its timings when Vite resolves the generated entry through a symlink", async () => {
  const { real, link } = await linkedProject()
  const plugin = pluginOf({ devtools: { actions: true } })
  const ssr = { environment: { name: "ssr" } }
  hook(plugin, "config").call(ssr, { root: link }, { command: "serve", isPreview: false, mode: "development" })
  const source = "createServerEntry(app, { actionTimings: false })"
  // A module id as Vite writes it: forward slashes on every platform.
  const transformed = hook(plugin, "transform").call(ssr, source, normalizePath(real) + generatedEntry)
  expect(transformed).toBe("createServerEntry(app, { actionTimings: true })")
})

it("leaves a module outside the project alone", async () => {
  const { link } = await linkedProject()
  const plugin = pluginOf({ devtools: { actions: true } })
  const ssr = { environment: { name: "ssr" } }
  hook(plugin, "config").call(ssr, { root: link }, { command: "serve", isPreview: false, mode: "development" })
  expect(hook(plugin, "transform").call(ssr, "actionTimings: false", "/elsewhere" + generatedEntry)).toBeUndefined()
})
