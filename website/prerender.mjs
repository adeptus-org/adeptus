// Markdown copies of every guide and API module, and the llms.txt index agents read,
// with absolute URLs. Set DOCS_ORIGIN to the site's public origin when building it for
// deployment; local builds point at the preview server.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { articles, markdown } from "./.vp/adeptus-ssr/entry.server.js"

const origin = new URL(process.env.DOCS_ORIGIN ?? "http://localhost:4178").origin
const at = (path) => new URL(path, origin).href
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.resolve("@adeptus/core")), "utf8"))
const generated = new URL("./src/generated/api/", import.meta.url)

const kinds = {
  class: "Class",
  const: "Value",
  enum: "Enum",
  event: "Event",
  field: "Field",
  function: "Function",
  interface: "Interface",
  member: "Member",
  namespace: "Namespace",
  other: "Value",
  type: "Type",
}
const groups = {
  class: "Classes",
  const: "Values",
  enum: "Enums",
  event: "Events",
  field: "Fields",
  function: "Functions",
  interface: "Interfaces",
  member: "Members",
  namespace: "Namespaces",
  other: "Values",
  type: "Types",
}
const oneLine = (text = "") => text.replace(/\s+/g, " ").trim()
const title = (module) => (module.module === "journal-events" ? "Journal events" : module.specifier)

function symbolMarkdown(symbol, depth) {
  const blocks = [`${"#".repeat(depth)} \`${symbol.path}\` (${kinds[symbol.kind] ?? symbol.kind})`]
  if (symbol.since) blocks.push(`Since ${symbol.since}.`)
  if (symbol.deprecated) blocks.push(`Deprecated: ${symbol.deprecated}`)
  if (symbol.doc ?? symbol.summary) blocks.push(symbol.doc ?? symbol.summary)
  if (symbol.declaration) blocks.push("```ts\n" + symbol.declaration + "\n```")
  for (const example of symbol.examples ?? []) blocks.push("```ts\n" + example + "\n```")
  for (const member of symbol.members ?? [])
    if (!member.internal) blocks.push(symbolMarkdown(member, Math.min(depth + 1, 6)))
  return blocks.join("\n\n")
}

function moduleMarkdown(module, url) {
  const blocks = [`# ${title(module)}`, url]
  if (module.module !== "journal-events") blocks.push(`\`import { … } from "${module.specifier}"\``)
  if (module.doc || module.summary) blocks.push(module.doc || module.summary)
  const sections = new Map()
  for (const symbol of module.symbols) {
    if (symbol.internal) continue
    const category = symbol.category ?? groups[symbol.kind] ?? "Other"
    sections.set(category, [...(sections.get(category) ?? []), symbol])
  }
  for (const [category, symbols] of [...sections].sort(([a], [b]) => a.localeCompare(b))) {
    blocks.push(`## ${category}`, ...symbols.map((symbol) => symbolMarkdown(symbol, 3)))
  }
  return blocks.join("\n\n")
}

async function apiModules() {
  const index = JSON.parse(await readFile(new URL("index.json", generated), "utf8"))
  const modules = []
  for (const entry of index) {
    modules.push(JSON.parse(await readFile(new URL(`${entry.pkg}/${entry.module}.json`, generated), "utf8")))
  }
  return modules
}

const guides = []
const index = [
  "# Adeptus",
  `> Full-stack TypeScript with Effect. Documentation for version ${version}.`,
  "Adeptus is a TypeScript framework built on Effect. Pages declare their URL, data and view. By default, a link navigation waits for essential data before changing the screen. The app starter renders on the server and hydrates in the browser. Each link below opens a Markdown guide.",
  "## Guides",
]
await mkdir("dist/docs", { recursive: true })
for (const article of articles) {
  const path = `/docs/${article.slug}.md`
  const guide = markdown(article, origin)
  index.push(`- [${article.title}](${at(path)}): ${oneLine(article.summary)}`)
  guides.push(guide)
  await writeFile("dist" + path, guide + "\n")
}

index.push(
  "## Agents",
  "- The packages ship guides that match the installed version: `node_modules/@adeptus/core/AGENTS.md` and the skills in `node_modules/@adeptus/core/skills/`, `node_modules/@adeptus/ui/AGENTS.md`, `node_modules/@adeptus/devtools/AGENTS.md`.",
  `- [Connect your agent](${at("/docs/agents.md")}): register the DevTools MCP server of a running app (\`/__adeptus/mcp\`) and the tools it offers.`,
  "## API",
)
const modules = await apiModules()
for (const module of modules) {
  const path = `/api/${module.pkg}/${module.module}`
  const text = moduleMarkdown(module, at(path))
  index.push(`- [${title(module)}](${at(path + ".md")}): ${oneLine(module.summary)}`)
  await mkdir(dirname("dist" + path + ".md"), { recursive: true })
  await writeFile("dist" + path + ".md", text + "\n")
}

await writeFile("dist/llms.txt", index.join("\n") + "\n")
await writeFile("dist/llms-full.txt", guides.join("\n\n---\n\n") + "\n")
const written = (await readdir("dist/api", { recursive: true })).filter((file) => file.endsWith(".md")).length
console.log(`Wrote ${articles.length} guides, ${written} API modules and llms.txt for ${origin}`)
