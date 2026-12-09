import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const framework = fileURLToPath(new URL("../packages/effect-router/", import.meta.url))
const manifest = JSON.parse(await readFile(join(framework, "package.json"), "utf8"))
const workspace = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
const vp = join(dirname(require.resolve("vite-plus/package.json")), "bin/vp")
const tsc = join(dirname(require.resolve("typescript/package.json")), "bin/tsc")
const sandbox = await mkdtemp(join(tmpdir(), "effect-router-consumers-"))
const consumer = join(sandbox, "consumer")
const excluded = new Set(["node_modules", "dist", ".vp", ".vite", ".vite-temp", ".wrangler", ".cloudflare", ".DS_Store"])

function node(cwd, ...args) {
  execFileSync(process.execPath, args, { cwd, stdio: "inherit" })
}

async function buildExample(name, tarball) {
  const directory = join(sandbox, name)
  await cp(new URL(`../examples/${name}/`, import.meta.url), directory, {
    recursive: true,
    filter: source => !excluded.has(basename(source)),
  })
  const path = join(directory, "package.json")
  const project = JSON.parse(await readFile(path, "utf8"))
  assert.ok(project.dependencies[manifest.name], `${name} must declare ${manifest.name}`)
  project.dependencies[manifest.name] = "file:" + tarball
  project.packageManager ??= workspace.packageManager
  await writeFile(path, JSON.stringify(project))
  node(directory, vp, "install", "--prefer-offline", "--no-frozen-lockfile")
  node(directory, join(directory, "node_modules/vite-plus/bin/vp"), "run", "build")
}

try {
  await mkdir(consumer)
  node(framework, vp, "pm", "pack", "--pack-destination", consumer)
  const tarballs = (await readdir(consumer)).filter(name => name.endsWith(".tgz"))
  assert.equal(tarballs.length, 1)
  const dependencies = { effect: manifest.devDependencies.effect, [manifest.name]: "file:./" + tarballs[0] }
  const project = { name: "consumer-test", private: true, type: "module", packageManager: workspace.packageManager, dependencies }
  const install = async () => {
    await writeFile(join(consumer, "package.json"), JSON.stringify(project))
    node(consumer, vp, "install", "--prefer-offline", "--no-frozen-lockfile")
  }
  await install()

  const installed = join(consumer, "node_modules", manifest.name)
  assert.ok(!existsSync(join(installed, "src")), "the package is built JavaScript and declarations")
  const dist = join(installed, "dist")
  const chunks = (await readdir(dist)).filter(name => name.endsWith(".js"))
  const sources = await Promise.all(chunks.map(name => readFile(join(dist, name), "utf8")))
  assert.ok(sources.some(source => /from\s*["']effect(?:["']|\/)/u.test(source)), "the generated JavaScript imports Effect")
  const fromFramework = createRequire(join(installed, "package.json"))
  const fromApp = createRequire(join(consumer, "package.json"))
  assert.equal(fromFramework.resolve("effect/package.json"), fromApp.resolve("effect/package.json"))
  assert.ok(!existsSync(join(consumer, "node_modules/vite")), "the Vite adapter is optional")

  const readme = await readFile(join(installed, "README.md"), "utf8")
  const example = readme.match(/```ts\n([\s\S]*?)\n```/u)?.[1]
  assert.ok(example, "the package README includes a TypeScript application")
  const subpaths = Object.keys(manifest.exports).filter(path => path !== "./vite")
  const imports = subpaths.map(path => `import "${manifest.name}${path.slice(1)}"`).join("\n")
  await writeFile(join(consumer, "index.ts"), example + "\n" + imports)
  const typecheck = async (types) => {
    const compilerOptions = {
      module: "NodeNext", target: "ES2024", lib: ["ES2024", "DOM", "DOM.Iterable"], types, strict: true, noEmit: true,
    }
    await writeFile(join(consumer, "tsconfig.json"), JSON.stringify({ compilerOptions: { ...compilerOptions, allowImportingTsExtensions: true }, include: ["*.ts", "pilot/*.ts"] }))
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
  await writeFile(join(consumer, "src/entry.server.ts"), `
    export const render = (request: Request) => new Response(new URL(request.url).pathname)
  `)
  await writeFile(join(consumer, "adapter.ts"), `
    import assert from "node:assert/strict"
    import { startSsr } from "${manifest.name}/vite"
    const server = await startSsr({ root: process.cwd(), port: 0 })
    try {
      const response = await fetch("http://127.0.0.1:" + server.port + "/products/a")
      assert.equal(response.status, 200)
      assert.equal(await response.text(), "/products/a")
    } finally {
      await server.close()
    }
  `)
  await cp(new URL("./adoption-pilot/", import.meta.url), join(consumer, "pilot"), { recursive: true })
  await typecheck(["node"])
  node(consumer, "--test", "pilot/pilot.test.ts")
  node(consumer, "adapter.ts")
  console.log("Tarball verified in an external application, with and without the Vite adapter.")
  for (const name of ["docs", "playground", "market", "supply"]) {
    await buildExample(name, join(consumer, tarballs[0]))
  }
} finally {
  await rm(sandbox, { recursive: true, force: true })
}
