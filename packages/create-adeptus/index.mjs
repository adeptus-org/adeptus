#!/usr/bin/env node
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { stdin, stdout } from "node:process"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import pkg from "./package.json" with { type: "json" }

const usage = "npm create adeptus@latest <folder> -- --template app|static|spa|cloudflare [--core <version-or-tarball>]"
const plugins = {
  app: "adeptus()",
  static: 'adeptus({ output: "static" })',
  spa: 'adeptus({ output: "spa" })',
  cloudflare: 'adeptus({ adapter: "cloudflare" }), cloudflare()',
}

async function options() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      template: { type: "string" },
      core: { type: "string", default: pkg.version },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  if (positionals.length > 1) throw new Error(usage)
  let [folder] = positionals
  let { template } = values
  if (stdin.isTTY && (!folder || !template)) {
    const prompt = createInterface({ input: stdin, output: stdout })
    try {
      if (!folder) folder = (await prompt.question("Project folder (my-app) ")).trim() || "my-app"
      if (!template) template = (await prompt.question("Template (app, static, spa, cloudflare) [app] ")).trim()
    } finally {
      prompt.close()
    }
  }
  if (!folder?.trim()) throw new Error(usage)
  template ||= "app"
  if (!Object.hasOwn(plugins, template)) throw new Error("Choose app, static, spa or cloudflare for --template.")
  return { folder: resolve(folder), template, core: values.core }
}

function viteConfig(template) {
  const worker = template === "cloudflare" ? 'import { cloudflare } from "@cloudflare/vite-plugin"\n' : ""
  return `import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
${worker}
export default defineConfig({
  plugins: [
    ${plugins[template]},
  ],
})
`
}

function manifest(name, template, core) {
  const scripts = { dev: "vp dev", build: "vp build", preview: "vp preview", typecheck: "tsc --noEmit" }
  if (template === "app" || template === "cloudflare") scripts.typecheck = "adeptus sync && tsc --noEmit"
  const devDependencies = {
    "@types/node": "^24.12.0",
    typescript: "7.0.2",
    vite: "npm:@voidzero-dev/vite-plus-core@8.4.0",
    "vite-plus": "1.9.0",
  }
  if (template === "app") scripts.start = "node dist/server/start.mjs"
  if (template === "cloudflare") {
    scripts.deploy = "vp build && cf deploy --prebuilt"
    devDependencies["@cloudflare/vite-plugin"] = "2.0.0-rc.10"
    devDependencies.cf = "1.0.0-rc.9"
  }
  return {
    name,
    private: true,
    type: "module",
    scripts,
    dependencies: { "@adeptus/core": core, effect: "4.2.0" },
    devDependencies,
  }
}

function create({ folder, template, core }) {
  const existing = lstatSync(folder, { throwIfNoEntry: false })
  if (existing && (!existing.isDirectory() || readdirSync(folder).length)) {
    throw new Error("Choose a new or empty folder. " + folder + " already exists.")
  }
  const name = basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 63).replace(/^-|-$/g, "")
  if (!name) throw new Error("Use a project name with at least one letter or number.")

  const read = file => readFileSync(new URL("./templates/" + file, import.meta.url), "utf8")
  const files = {
    "vite.config.ts": viteConfig(template),
    "tsconfig.json": read("tsconfig.json"),
    "src/app.ts": read("src/app.ts"),
    "src/style.css": read("src/style.css"),
    ".gitignore": "node_modules/\ndist/\n.vp/\n.cloudflare/\nsrc/.adeptus/\n.env*\n",
  }
  if (template === "static") {
    files["src/app.ts"] += "\nexport const pagePaths = [app.href(home), ...trails.map(name => app.href(trail, { name }))]\n"
  }
  if (template === "cloudflare") {
    files["src/app.server.ts"] = 'import { Layer } from "effect"\n\nexport const services = Layer.empty\n'
    files["worker.ts"] = read("worker.ts.template")
    files["cloudflare.config.ts"] = read("cloudflare.config.ts").replace("adeptus-project", name)
    files["index.html"] = read("index.html")
  }
  if (core.endsWith(".tgz")) {
    files["adeptus-core.tgz"] = readFileSync(core)
    core = "file:./adeptus-core.tgz"
  } else if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(core)) {
    throw new Error("Pass a version like " + pkg.version + " or an .tgz file for --core.")
  }
  files["package.json"] = JSON.stringify(manifest(name, template, core), null, 2) + "\n"

  mkdirSync(folder, { recursive: true })
  mkdirSync(resolve(folder, "src"))
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(resolve(folder, file), content, { flag: "wx" })
  }
  console.log(`Created ${name} in ${folder}\nRun npm install and npm run dev in that folder.`)
}

try {
  const project = await options()
  if (project) create(project)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
