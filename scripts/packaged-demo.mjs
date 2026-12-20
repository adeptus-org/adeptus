import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cp, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const vp = join(dirname(require.resolve("vite-plus/package.json")), "bin/vp")
const workspace = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
const excluded = new Set([
  "node_modules",
  "dist",
  ".vp",
  ".vite",
  ".vite-temp",
  ".wrangler",
  ".cloudflare",
  ".DS_Store",
])
export const demos = ["docs", "playground", "market", "supply"]
export const examples = [...demos, "weather", "orbit"]
/** What an example reads from the repository besides itself: the docs show the starter. */
const borrowed = { docs: ["packages/create-adeptus/templates"] }
/** Where an example lives in the repository: the docs are the website, beside packages. */
const folderOf = (name) => (name === "docs" ? "website" : `examples/${name}`)

/** Install the selected archives as an external consumer, then run the example's own scripts. */
export async function runPackagedDemo(name, tarball, scripts, { siblings = {}, playwright } = {}) {
  assert.ok(examples.includes(name), `Unknown example: ${name}`)
  const sandbox = await mkdtemp(join(tmpdir(), `adeptus-${name}-`))
  // The example keeps its place in the repository's layout, beside what it reads from it.
  const folder = folderOf(name)
  const directory = join(sandbox, folder)
  try {
    await cp(new URL(`../${folder}/`, import.meta.url), directory, {
      recursive: true,
      filter: (source) => !excluded.has(basename(source)),
    })
    for (const path of borrowed[name] ?? []) {
      await cp(new URL(`../${path}/`, import.meta.url), join(sandbox, path), { recursive: true })
    }
    const pkgPath = join(directory, "package.json")
    const project = JSON.parse(await readFile(pkgPath, "utf8"))
    assert.ok(project.dependencies["@adeptus/core"], `${name} must declare @adeptus/core`)
    for (const script of scripts) assert.ok(project.scripts[script], `${name} has no ${script} script`)
    // Test the same browser tooling as the workspace. A fresh install of a
    // moving range may resolve Playwright ahead of its matching core package.
    if (playwright && project.devDependencies?.playwright === workspace.devDependencies.playwright) {
      project.devDependencies.playwright = playwright
    }
    const archives = new Map()
    const packages = { ...siblings, "@adeptus/core": tarball }
    // A local deploy may only supply the core tarball. Pack the optional
    // workspaces used by this app so npm never substitutes a registry copy.
    for (const folder of ["adeptus-ui", "adeptus-devtools"]) {
      const cwd = fileURLToPath(new URL(`../packages/${folder}/`, import.meta.url))
      const { name, version } = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"))
      if (packages[name] || !Object.hasOwn(project.dependencies, name)) continue
      execFileSync(process.execPath, [vp, "pm", "pack", "--pack-destination", directory], { cwd, stdio: "inherit" })
      packages[name] = join(directory, folder + "-" + version + ".tgz")
    }
    for (const [dependency, path] of Object.entries(packages)) {
      if (!Object.hasOwn(project.dependencies, dependency)) continue
      assert.ok(path.endsWith(".tgz"), `Expected a local .tgz package for ${dependency}`)
      const archive = await readFile(path)
      const filename =
        dependency === "@adeptus/core" ? "framework.tgz" : `${dependency.replace(/^@/, "").replace("/", "-")}.tgz`
      project.dependencies[dependency] = "file:" + filename
      archives.set(dependency, "sha512-" + createHash("sha512").update(archive).digest("base64"))
      await writeFile(join(directory, filename), archive)
    }
    project.packageManager ??= workspace.packageManager
    // cf uses the workspace manifest to find the Vite plugin for nested Workers.
    const prefix = `${folder}/`
    const nested = workspace.workspaces
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length))
    if (nested.length) project.workspaces = [...new Set([...(project.workspaces ?? []), ...nested])]
    await writeFile(pkgPath, JSON.stringify(project))

    const run = (...args) => execFileSync(process.execPath, args, { cwd: directory, stdio: "inherit" })
    run(vp, "install", "--prefer-offline", "--no-frozen-lockfile")
    const lock = JSON.parse(await readFile(join(directory, "package-lock.json"), "utf8"))
    const peers = new Set()
    for (const [dependency, integrity] of archives) {
      const key = `node_modules/${dependency}`
      const installed = join(directory, key)
      const manifest = JSON.parse(await readFile(join(installed, "package.json"), "utf8"))
      const locked = lock.packages[key]
      assert.equal(manifest.name, dependency, `The archive must contain ${dependency}`)
      assert.ok((await lstat(installed)).isDirectory(), "Expected an installed package directory")
      assert.equal(locked.resolved, project.dependencies[dependency])
      assert.equal(locked.integrity, integrity, `Installed ${dependency} does not match the selected tarball`)
      for (const peer of Object.keys(manifest.peerDependencies ?? {})) {
        if (manifest.peerDependenciesMeta?.[peer]?.optional) continue
        assert.ok(lock.packages[`node_modules/${peer}`], `${dependency} needs the app's ${peer}`)
        assert.ok(!lock.packages[`${key}/node_modules/${peer}`], `${dependency} must share the app's ${peer}`)
        peers.add(peer)
      }
      console.log(`${name} installed ${manifest.name}@${manifest.version} (${integrity})`)
    }
    // Have the package manager check version ranges on the installed peer edges.
    if (archives.size > 1) run(vp, "pm", "ls", "--depth", "1", "--", ...peers)
    for (const script of scripts) run(join(directory, "node_modules/vite-plus/bin/vp"), "run", script)
    if (name === "docs" && scripts.includes("build")) {
      // The reference must keep namespace members outside the workspace too.
      for (const [module, path] of [
        ["core/index", "Route.define"],
        ["core/web", "App.layout"],
        ["ui/switch", "Switch.local"],
        ["devtools/index", "Devtools.layer"],
      ]) {
        const file = join(directory, "src/generated/api", module + ".json")
        const { symbols } = JSON.parse(await readFile(file, "utf8"))
        const member = symbols.flatMap((symbol) => symbol.members ?? []).find((entry) => entry.path === path)
        assert.ok(member?.summary && member.since, `Missing documentation for ${path} in the packaged site`)
      }
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [name, tarball, ...extra] = process.argv.slice(2)
  if (!demos.includes(name) || !tarball || extra.length) {
    console.error(`Usage: npm run deploy:demo -- <${demos.join("|")}> <path-to-adeptus.tgz>`)
    process.exitCode = 1
  } else {
    await runPackagedDemo(name, tarball, name === "supply" ? ["deploy:api", "deploy:storefront"] : ["deploy"])
  }
}
