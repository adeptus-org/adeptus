// Check what agents read: every `ts` block in the package guides and skills
// compiles, and every `Namespace.member` named in their prose exists in the
// installed packages. A block compiles on its own, unless its first line names its
// file (`// src/app.ts`): the named blocks of one document form one project. The READMEs
// also show excerpts, which use names their text explains: those are only checked for
// imports that do not exist. Every block follows @adeptus/core/lint and @adeptus/ui/lint.
import { Replay } from "@adeptus/core"
import { recommended } from "@adeptus/core/lint"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join, relative } from "node:path"

const packages = ["adeptus", "adeptus-ui", "adeptus-devtools"]
const readmes = ["README.md", ...[...packages, "create-adeptus"].map((pkg) => `packages/${pkg}/README.md`)]
const block = /^```ts\n([\s\S]*?)\n```$/gm
const fence = /^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm
const member = /\b([A-Z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)\b/g
/** What an excerpt leaves out: a name, or a file of the app it belongs to. */
const unresolved = /error TS(?:2304|2552|18004): |error TS2307: Cannot find module '\.\.?\//
/** An import no excerpt excuses: a package entry or an export that does not exist. */
const missingImport = /error TS(?:2305|2614|2724): |error TS(?:2307|2882): [^']*'[^.]/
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
  return [...files, ...readmes]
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
const mayExcerpt = new Set()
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
    if (readmes.includes(file)) {
      sources.set(`${label}-${index + 1}.ts`, source)
      mayExcerpt.add(`${label}-${index + 1}.ts`)
      return
    }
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
  if (readmes.includes(file)) continue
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
    // A block without imports is still a module of its own.
    await writeFile(module, mayExcerpt.has(path) ? source + "\nexport {}\n" : source)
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
      "--pretty",
      "false",
      ...modules,
    ],
    { encoding: "utf8" },
  )
  // One entry per diagnostic: its indented lines explain it.
  const diagnostics = compile.stdout.split(/\n(?=\S)/).filter((entry) => entry.trim() !== "")
  const fileOf = (entry) => relative(dir, entry.slice(0, entry.indexOf("(")))
  const excerpts = new Set(diagnostics.filter((entry) => unresolved.test(entry)).map(fileOf))
  const failures = diagnostics.filter((entry) => {
    const path = fileOf(entry)
    return !mayExcerpt.has(path) || !excerpts.has(path) || missingImport.test(entry)
  })
  await writeFile(
    join(dir, "lint.json"),
    JSON.stringify({
      jsPlugins: ["@adeptus/core/lint", "@adeptus/ui/lint"],
      categories: { correctness: "off" },
      rules: { ...recommended, "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
    }),
  )
  const lint = spawnSync("npx", ["vp", "lint", "-c", join(dir, "lint.json"), "--no-ignore", dir], { encoding: "utf8" })
  if (failures.length || (compile.status !== 0 && diagnostics.length === 0) || lint.status !== 0) {
    process.exitCode = 1
    console.error([...failures, compile.stderr, lint.status === 0 ? "" : lint.stdout + lint.stderr].join("\n"))
    console.error("Fix the examples above. Each file is named after its document and its block number or file.")
  } else {
    const partial = [...mayExcerpt].filter((path) => excerpts.has(path)).length
    console.log(`Compiled ${sources.size} examples from ${files.length} documents, ${partial} of them README excerpts`)
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}
