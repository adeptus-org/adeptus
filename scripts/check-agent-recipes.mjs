// Check what agents read: every `ts` block in the package guides and skills
// compiles, and every `Namespace.member` named in their prose exists in the
// installed packages. A block compiles on its own, unless its first line names its
// file (`// src/app.ts`): the named blocks of one document form one project.
import { Replay } from "@adeptus/core"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

const packages = ["adeptus", "adeptus-ui", "adeptus-devtools"]
const block = /^```ts\n([\s\S]*?)\n```$/gm
const fence = /^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm
const member = /\b([A-Z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)\b/g
const named = /^\/\/ ((?:[\w-]+\/)*[\w.-]+\.ts)\n/

async function documents() {
  const files = []
  for (const pkg of packages) {
    files.push(`packages/${pkg}/AGENTS.md`)
    const skills = `packages/${pkg}/skills`
    if (!existsSync(skills)) continue
    for (const entry of await readdir(skills, { recursive: true })) {
      if (entry.endsWith(".md")) files.push(join(skills, entry))
    }
  }
  return files
}

/** The value namespaces an agent can import: the exports of every public entry
 * point of the three packages and the Effect modules the guides name, and each
 * entry point itself under its capitalized name (`import * as Cache from
 * "@adeptus/core/cache"`). */
async function namespaces() {
  const specifiers = ["effect", "effect/testing", "effect/http"]
  for (const name of ["@adeptus/core", "@adeptus/ui", "@adeptus/devtools"]) {
    const manifest = JSON.parse(await readFile(`node_modules/${name}/package.json`, "utf8"))
    for (const path of Object.keys(manifest.exports)) {
      // `./internal` is the framework's own: no guide may point an agent at it.
      if (!/\.(css|json)$/.test(path) && path !== "./internal") specifiers.push(name + path.slice(1))
    }
  }
  const found = new Map()
  const add = (name, value) => found.set(name, [...(found.get(name) ?? []), value])
  for (const specifier of specifiers) {
    const module = await import(specifier)
    const last = specifier.split("/").at(-1)
    add(last[0].toUpperCase() + last.slice(1).replace(/-(\w)/g, (_, c) => c.toUpperCase()), module)
    for (const [name, value] of Object.entries(module)) add(name, value)
  }
  return found
}

const files = await documents()
const exported = await namespaces()
const problems = []
const sources = new Map()
const standalone = new Set()
for (const file of files) {
  const text = await readFile(file, "utf8")
  const compiled = [...text.matchAll(block)].map(([, source]) => source)
  const fenced = [...text.matchAll(fence)]
  const typescript = fenced.filter(([source]) => /^[ \t]*```(?:ts|typescript|tsx)\b/.test(source))
  if (typescript.length !== compiled.length) {
    problems.push(`${file}: write TypeScript examples as unindented \`\`\`ts blocks so they are compiled`)
  }
  const label = file
    .replace(/^packages\//, "")
    .replace(/\.md$/, "")
    .replace(/\W+/g, "-")
  compiled.forEach((source, index) => {
    const path = named.exec(source)?.[1]
    if (path) sources.set(join(label, path), source)
    else if (!standalone.has(source)) sources.set(`${label}-${index + 1}.ts`, source)
    standalone.add(source)
  })
  if (file.endsWith("SKILL.md")) {
    const [, name, description] = /^---\nname: ([\w-]+)\ndescription: (.+)\n---\n/.exec(text) ?? []
    if (name !== basename(dirname(file))) problems.push(`${file}: name the skill after its folder in the frontmatter`)
    if (!description?.startsWith("Use when") || description.length > 1024) {
      problems.push(`${file}: start the description with "Use when" and keep it under 1024 characters`)
    }
  }
  const prose = text.replace(fence, "")
  for (const [name, namespace, key] of prose.matchAll(member)) {
    const owners = exported.get(namespace)
    if (owners && !owners.some((owner) => owner !== null && key in Object(owner))) {
      problems.push(`${file}: ${name} is not exported by the installed packages`)
    }
  }
}
if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}

const dir = await mkdtemp("agent-recipes-")
try {
  await writeFile(
    join(dir, "routes.ts"),
    `
    import { Route } from "@adeptus/core"
    export const tree = Route.tree([{ path: "/", route: Route.define({ id: "home" }) }])
  `,
  )
  sources.set(
    "replay.ts",
    Replay.toVitest({ start: "/", events: [] }, { appImport: "./routes", appExport: "tree", routes: "tree" }),
  )
  const modules = []
  for (const [path, source] of sources) {
    const module = join(dir, path)
    await mkdir(dirname(module), { recursive: true })
    await writeFile(module, source)
    modules.push(module)
  }
  const compile = spawnSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--module",
      "preserve",
      "--target",
      "esnext",
      "--types",
      "node,vite/client",
      ...modules,
    ],
    { stdio: "inherit" },
  )
  if (compile.status !== 0) {
    process.exitCode = 1
    console.error("Fix the examples above. Each file is named after its document and its block number or file.")
  } else console.log(`Compiled ${sources.size} examples from ${files.length} agent documents`)
} finally {
  await rm(dir, { recursive: true, force: true })
}
