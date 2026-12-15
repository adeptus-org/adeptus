import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { examples, runPackagedDemo } from "./packaged-demo.mjs"

const require = createRequire(import.meta.url)
const framework = fileURLToPath(new URL("../packages/adeptus/", import.meta.url))
const manifest = JSON.parse(await readFile(join(framework, "package.json"), "utf8"))
const workspace = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
const vp = join(dirname(require.resolve("vite-plus/package.json")), "bin/vp")
const tsc = join(dirname(require.resolve("typescript/package.json")), "bin/tsc")
const sandbox = await mkdtemp(join(tmpdir(), "adeptus-consumers-"))
const consumer = join(sandbox, "consumer")

function node(cwd, ...args) {
  execFileSync(process.execPath, args, { cwd, stdio: "inherit" })
}

async function pack(directory, destination) {
  await mkdir(destination)
  node(directory, vp, "pm", "pack", "--pack-destination", destination)
  const tarballs = (await readdir(destination)).filter((name) => name.endsWith(".tgz"))
  assert.equal(tarballs.length, 1, `Expected one archive from ${directory}`)
  return tarballs[0]
}

try {
  const tarball = await pack(framework, consumer)
  const dependencies = { effect: manifest.devDependencies.effect, [manifest.name]: "file:./" + tarball }
  const project = {
    name: "consumer-test",
    private: true,
    type: "module",
    packageManager: workspace.packageManager,
    dependencies,
  }
  const install = async () => {
    await writeFile(join(consumer, "package.json"), JSON.stringify(project))
    node(consumer, vp, "install", "--prefer-offline", "--no-frozen-lockfile")
  }
  await install()

  const installed = join(consumer, "node_modules", manifest.name)
  assert.ok(!existsSync(join(installed, "src")), "the package is built JavaScript and declarations")
  const dist = join(installed, "dist")
  assert.ok(!("./devtools" in manifest.exports), "the DevTools panel only ships in @adeptus/devtools")
  assert.ok(!existsSync(join(dist, "devtools.js")), "no retired DevTools entry ships in @adeptus/core")
  const chunks = (await readdir(dist, { recursive: true })).filter((name) => name.endsWith(".js"))
  const sources = await Promise.all(chunks.map((name) => readFile(join(dist, name), "utf8")))
  assert.ok(
    sources.some((source) => /from\s*["']effect(?:["']|\/)/u.test(source)),
    "the generated JavaScript imports Effect",
  )
  assert.ok(
    sources.every((source) => !/["']effect\/ui(?:["']|\/)/u.test(source)),
    "the router operates independently of Effect UI",
  )
  const panelMarkers = [
    "data-adeptus-devtools",
    "data-adeptus-picker",
    "adeptus:devtools",
    "adeptus:event",
    "PopoutClaim",
  ]
  for (const marker of panelMarkers) {
    assert.ok(
      sources.every((source) => !source.includes(marker)),
      `the framework excludes the DevTools implementation (${marker})`,
    )
  }
  const fromFramework = createRequire(join(installed, "package.json"))
  const fromApp = createRequire(join(consumer, "package.json"))
  assert.equal(fromFramework.resolve("effect/package.json"), fromApp.resolve("effect/package.json"))
  assert.ok(!existsSync(join(consumer, "node_modules/vite")), "the Vite adapter is optional")

  const readme = await readFile(join(installed, "README.md"), "utf8")
  const example = readme.match(/```ts\n([\s\S]*?)\n```/u)?.[1]
  assert.ok(example, "the package README includes a TypeScript application")
  // Every entry with declarations. Those for a Node host (its HTTP server, the Vite
  // adapter) need Node's types: they are checked once those are installed.
  const entries = Object.entries(manifest.exports).flatMap(([path, target]) =>
    typeof target === "object" ? [path] : [],
  )
  const forNode = new Set(["./node", "./vite"])
  const importsOf = (paths) => paths.map((path) => `import "${manifest.name}${path.slice(1)}"`).join("\n")
  await writeFile(join(consumer, "index.ts"), example + "\n" + importsOf(entries.filter((path) => !forNode.has(path))))
  const typecheck = async (types) => {
    const compilerOptions = {
      module: "NodeNext",
      target: "ES2024",
      lib: ["ES2024", "DOM", "DOM.Iterable"],
      types,
      strict: true,
      noEmit: true,
    }
    await writeFile(
      join(consumer, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { ...compilerOptions, allowImportingTsExtensions: true },
        include: ["*.ts", "pilot/*.ts"],
      }),
    )
    node(consumer, tsc, "-p", "tsconfig.json")
  }
  await typecheck([])
  node(consumer, "index.ts")

  dependencies.vite = manifest.devDependencies.vite
  dependencies["@types/node"] = require("@types/node/package.json").version
  await install()
  await cp(new URL("./package-size-smoke.mjs", import.meta.url), join(consumer, "package-size-smoke.mjs"))
  node(consumer, "package-size-smoke.mjs")
  await mkdir(join(consumer, "src"))
  await writeFile(join(consumer, "index.html"), "<!doctype html><div id='app'></div>")
  await writeFile(
    join(consumer, "src/entry.server.ts"),
    `
    export const render = (request: Request) => new Response(new URL(request.url).pathname)
  `,
  )
  await writeFile(
    join(consumer, "adapter.ts"),
    `
    import assert from "node:assert/strict"
    import { startSsr } from "${manifest.name}/vite"
    const server = await startSsr({ root: process.cwd(), port: 0, host: "127.0.0.1" })
    try {
      const response = await fetch("http://127.0.0.1:" + server.port + "/products/a")
      assert.equal(response.status, 200)
      assert.equal(await response.text(), "/products/a")
    } finally {
      await server.close()
    }
  `,
  )
  await cp(new URL("./adoption-pilot/", import.meta.url), join(consumer, "pilot"), { recursive: true })
  await writeFile(join(consumer, "hosts.ts"), importsOf([...forNode]))
  await typecheck(["node"])
  node(consumer, "--test", "pilot/pilot.test.ts")
  node(consumer, "adapter.ts")
  console.log("Tarball verified in an external application, with and without the Vite adapter.")
  // Build in peer order, once per QA run. The standalone router consumer above
  // must still work without either of these optional packages.
  const siblings = {}
  for (const folder of ["adeptus-ui", "adeptus-devtools"]) {
    const directory = join(dirname(framework), folder)
    const { name } = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
    const destination = join(sandbox, folder)
    const archive = await pack(directory, destination)
    siblings[name] = join(destination, archive)
  }
  const playwright = require("playwright/package.json").version
  for (const name of examples) {
    await runPackagedDemo(name, join(consumer, tarball), ["build"], { siblings, playwright })
  }
} finally {
  await rm(sandbox, { recursive: true, force: true })
}
