import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cp, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"

const require = createRequire(import.meta.url)
const vp = join(dirname(require.resolve("vite-plus/package.json")), "bin/vp")
const workspace = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
const excluded = new Set(["node_modules", "dist", ".vp", ".vite", ".vite-temp", ".wrangler", ".cloudflare", ".DS_Store"])
export const demos = ["docs", "playground", "market", "supply"]

/** Install the selected archive as an external consumer, then run the example's own scripts. */
export async function runPackagedDemo(name, tarball, scripts) {
  assert.ok(demos.includes(name), `Unknown demo: ${name}`)
  assert.ok(tarball.endsWith(".tgz"), "Expected a local .tgz package")
  const archive = await readFile(tarball)
  const integrity = "sha512-" + createHash("sha512").update(archive).digest("base64")
  const directory = await mkdtemp(join(tmpdir(), `effect-router-${name}-`))
  try {
    await cp(new URL(`../examples/${name}/`, import.meta.url), directory, {
      recursive: true,
      filter: source => !excluded.has(basename(source)),
    })
    const pkgPath = join(directory, "package.json")
    const project = JSON.parse(await readFile(pkgPath, "utf8"))
    assert.ok(project.dependencies["effect-router"], `${name} must declare effect-router`)
    for (const script of scripts) assert.ok(project.scripts[script], `${name} has no ${script} script`)
    project.dependencies["effect-router"] = "file:framework.tgz"
    project.packageManager ??= workspace.packageManager
    // cf uses the workspace manifest to find the Vite plugin for nested Workers.
    const prefix = `examples/${name}/`
    const nested = workspace.workspaces.filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length))
    if (nested.length) project.workspaces = [...new Set([...(project.workspaces ?? []), ...nested])]
    await writeFile(join(directory, "framework.tgz"), archive)
    await writeFile(pkgPath, JSON.stringify(project))

    const run = (...args) => execFileSync(process.execPath, args, { cwd: directory, stdio: "inherit" })
    run(vp, "install", "--prefer-offline", "--no-frozen-lockfile")
    const installed = join(directory, "node_modules/effect-router")
    const manifest = JSON.parse(await readFile(join(installed, "package.json"), "utf8"))
    const lock = JSON.parse(await readFile(join(directory, "package-lock.json"), "utf8"))
    const locked = lock.packages["node_modules/effect-router"]
    assert.equal(manifest.name, "effect-router", "The archive must contain effect-router")
    assert.ok((await lstat(installed)).isDirectory(), "Expected an installed package directory")
    assert.equal(locked.resolved, project.dependencies["effect-router"])
    assert.equal(locked.integrity, integrity, "Installed archive does not match the selected tarball")
    console.log(`${name} installed ${manifest.name}@${manifest.version} (${integrity})`)
    for (const script of scripts) run(join(directory, "node_modules/vite-plus/bin/vp"), "run", script)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [name, tarball, ...extra] = process.argv.slice(2)
  if (!demos.includes(name) || !tarball || extra.length) {
    console.error(`Usage: npm run deploy:demo -- <${demos.join("|")}> <path-to-effect-router.tgz>`)
    process.exitCode = 1
  } else {
    await runPackagedDemo(name, tarball, name === "supply" ? ["deploy:api", "deploy:storefront"] : ["deploy"])
  }
}
