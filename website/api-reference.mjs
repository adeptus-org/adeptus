// The API reference, read from the type declarations of the packages this site
// installs, with the TypeScript 7 compiler API. For every entry point in each
// package's `exports`, it writes one JSON module of its exports (name, kind,
// declaration, summary and the docgen tags `@since`, `@category`, `@example`,
// `@deprecated`) to the site, and a catalogue of the router's journal events. It
// lives with the site, so a copy of the site built against packed archives writes its
// reference from them.
//
//   node api-reference.mjs                   write src/generated/api/
//   node api-reference.mjs --check           fail on a public export missing its summary,
//                                            @since or @category that the repository's
//                                            baseline does not already list
//   node api-reference.mjs --write-baseline  record today's gaps (the baseline may only shrink)
//
// In the repository, `npm run docs:api` and `npm run check:api` run it. It reads
// `dist/*.d.ts`: build the packages first (`npm run build:framework`).
import { execFileSync } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { API, SignatureKind, SymbolFlags } from "typescript/unstable/sync"

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, "src/generated/api")
const baselineFile = join(root, "../scripts/api-docs-baseline.json")
const require = createRequire(join(root, "package.json"))
const [mode = "write"] = process.argv.slice(2).map((flag) => flag.replace(/^--/, ""))
if (!["write", "check", "write-baseline"].includes(mode)) {
  console.error("Usage: node api-reference.mjs [--check | --write-baseline]")
  process.exit(1)
}

/** The packages, by the slug their pages live under, where this site resolves them. */
const packages = [
  { slug: "core", name: "@adeptus/core" },
  { slug: "ui", name: "@adeptus/ui" },
  { slug: "devtools", name: "@adeptus/devtools" },
].map(({ slug, name }) => ({ slug, dir: dirname(realpathSync(require.resolve(name + "/package.json"))) }))

/** A declaration's longest text kept on a page; longer ones end with a marker. */
const MAX_DECLARATION = 2500

// TypeScript canonicalizes paths on case-insensitive file systems. Compare
// against the actual install roots for both workspace links and npm archives.
const canonical = (path) => String(path).replaceAll("\\", "/").toLowerCase()
const distRoots = packages.map(({ dir }) => canonical(join(dir, "dist")) + "/")

/** How deep namespaces are walked: `Query`, then `Query.define`. */
const MAX_DEPTH = 2

async function entryPoints() {
  const entries = []
  for (const { slug, dir } of packages) {
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"))
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      // The framework's own entry (`./internal`) is not public API: no page documents it.
      if (subpath === "./internal") continue
      const types = typeof target === "object" && target !== null ? target.types : undefined
      if (typeof types !== "string") continue
      const file = join(dir, types)
      if (!existsSync(file)) {
        throw new Error(`${relative(root, file)} is missing: run npm run build:framework first.`)
      }
      const module = subpath === "." ? "index" : subpath.slice(2).replaceAll("/", "-")
      entries.push({ pkg: slug, module, specifier: manifest.name + subpath.slice(1), file, dir })
    }
  }
  return entries
}

/** The tsconfig the compiler opens: every entry's declarations, nothing else. */
async function project(entries) {
  const cache = join(root, "node_modules/.cache/api-docs")
  await mkdir(cache, { recursive: true })
  const config = join(cache, "tsconfig.json")
  await writeFile(
    config,
    JSON.stringify(
      {
        compilerOptions: {
          module: "preserve",
          moduleResolution: "bundler",
          target: "esnext",
          lib: ["esnext", "dom", "dom.iterable"],
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: ["node"],
        },
        files: entries.map((entry) => entry.file),
      },
      null,
      2,
    ),
  )
  return config
}

/** A part function's declaration: `readonly Next: RequiredPartFn<P, "a" | "button",
 * "next", never>` gives its presence, its tags, its slot and the tags `as` may pick. */
const partDeclaration =
  /^readonly [\w$]+: (Required|Optional)PartFn<[\s\S]+, ((?:"[\w-]+"(?: \| )?)+), "([\w-]+)", (never|(?:"[\w-]+"(?: \| )?)+)>;?$/
const quoted = (union) => [...union.matchAll(/"([\w-]+)"/g)].map((found) => found[1])
const either = new Intl.ListFormat("en", { type: "disjunction" })
const element = (tag) => `${/^(?:[aeio]|h\d)/.test(tag) ? "an" : "a"} \`<${tag}>\``

const leadingTrivia = /^(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*/

/** The comment at the top of a declaration file, when it describes the module. */
function moduleComment(text) {
  const match = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text)
  if (!match) return ""
  return match[1]
    .split("\n")
    .map((line) => line.replace(/^\s*\* ?/, ""))
    .join("\n")
    .trim()
}

const summaryOf = (doc) =>
  doc
    .split(/\n\s*\n/)[0]
    ?.replace(/\s+/g, " ")
    .trim() ?? ""

function tagsOf(tags) {
  const text = (name) => tags.filter((tag) => tag.name === name).map((tag) => (tag.text ?? "").trim())
  return {
    since: text("since")[0] ?? null,
    category: text("category")[0] ?? null,
    examples: text("example")
      .map((example) => example.replace(/^```\w*\n?|\n?```$/g, "").trim())
      .filter(Boolean),
    deprecated: text("deprecated")[0] ?? null,
    internal: tags.some((tag) => tag.name === "internal"),
  }
}

function kindOf(flags) {
  if (flags & SymbolFlags.Class) return "class"
  if (flags & SymbolFlags.Function) return "function"
  if (flags & SymbolFlags.Interface) return "interface"
  if (flags & SymbolFlags.TypeAlias) return "type"
  if (flags & SymbolFlags.Enum) return "enum"
  if (flags & (SymbolFlags.ValueModule | SymbolFlags.NamespaceModule)) return "namespace"
  if (flags & SymbolFlags.Variable) return "const"
  if (flags & (SymbolFlags.Property | SymbolFlags.Method)) return "member"
  return "other"
}

function makeReader(checker, files) {
  const texts = new Map()
  const textOf = (path) => {
    if (!texts.has(path)) texts.set(path, files.get(path) ?? "")
    return texts.get(path)
  }
  /** The declaration as written in the declaration file, without its comments. */
  const declarationOf = (symbol) => {
    const parts = []
    for (const handle of symbol.declarations.slice(0, 3)) {
      const node = handle.resolve()
      if (!node) continue
      const text = textOf(String(handle.path)).slice(node.pos, node.end).replace(leadingTrivia, "").trim()
      if (text) parts.push(text)
    }
    const text = parts.join("\n")
    return text.length > MAX_DECLARATION ? text.slice(0, MAX_DECLARATION) + "\n// …" : text
  }
  const docOf = (symbol) => ({
    doc: checker.getDocumentationCommentOfSymbol(symbol).trim(),
    tags: tagsOf(checker.getJsDocTagsOfSymbol(symbol)),
  })
  /** A module re-exported as a namespace (`export * as Bridge from "./Bridge"`) has no
   * comment of its own: the comment at the top of its module describes it, tags included.
   * The declaration bundler writes that namespace as `declare namespace Bridge_d_exports`. */
  const namespaceDocOf = (symbol) => {
    const own = docOf(symbol)
    const handle = symbol.declarations[0]
    const reexported =
      symbol.flags & SymbolFlags.ValueModule &&
      !(symbol.flags & SymbolFlags.Variable) &&
      symbol.name.endsWith("_d_exports")
    if (own.doc || !reexported || !handle) return own
    const lines = moduleComment(textOf(String(handle.path))).split("\n")
    const start = lines.findIndex((line) => line.startsWith("@"))
    const body = start === -1 ? lines : lines.slice(0, start)
    const tags = (start === -1 ? [] : lines.slice(start)).reduce((found, line) => {
      const tag = /^@(\w+)\s*(.*)$/.exec(line)
      if (tag) return [...found, { name: tag[1], text: tag[2] }]
      const last = found.at(-1)
      return last ? [...found.slice(0, -1), { ...last, text: `${last.text}\n${line}` }] : found
    }, [])
    return { doc: body.join("\n").trim(), tags: tagsOf(tags) }
  }
  const target = (symbol) => (symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol)
  const ours = (symbol) =>
    symbol?.declarations.some((handle) => distRoots.some((dir) => canonical(handle.path).startsWith(dir))) ?? false

  /** An object written as a namespace (`export const Route = { define, tree }`): its
   * members' documentation is the documentation of what each one holds. */
  const objectMembers = (symbol, depth, path) => {
    const type = checker.getTypeOfSymbol(symbol)
    if (!type) return []
    // Only what the package declares: a schema's or a class's inherited API is Effect's.
    const owner = docOf(symbol)
    return checker
      .getPropertiesOfType(type)
      .filter(ours)
      .map((property) => {
        const held = heldBy(property)
        const own = docOf(property)
        const described = held && !own.doc ? held : property
        const declaration = declarationOf(described)
        const part = own.doc ? undefined : partDocOf(property, declaration, symbol.name, owner, own)
        return entry(
          property.name,
          kindOf(described.flags),
          declaration,
          part ?? docOf(described),
          [],
          `${path}.${property.name}`,
        )
      })
  }

  /** A UI control's part, as `createParts` declares it (`readonly Trigger:
   * RequiredPartFn<P, "button", "trigger", never>`), is documented from that
   * declaration: its slot, its element, whether it comes and goes, and the props
   * the slot takes. It is as old as its control and filed under Parts, unless its
   * own comment gives a `@since`. */
  const partDocOf = (property, declaration, control, owner, own) => {
    const match = partDeclaration.exec(declaration)
    if (!match) return undefined
    const [, presence, tags, slot, alternates] = match
    // A part named by two tags is a link: an anchor while it has an href.
    const [tag, unlinked] = quoted(tags).sort((a, b) => Number(b === "a") - Number(a === "a"))
    const drawn = unlinked
      ? `as ${element(tag)} while the primitive gives it an \`href\`, otherwise as ${element(unlinked)}`
      : `as ${element(tag)}`
    const shown = presence === "Optional" ? ", only while the primitive says the part is present" : ""
    const others = quoted(alternates).filter((alternate) => alternate !== tag)
    const picked = others.length ? `, and \`as\` draws it as ${either.format(others.map(element))} instead` : ""
    const { required, props } = slotPropsOf(property)
    const doc = [
      `Draws the \`${slot}\` slot of \`${control}\` ${drawn}${shown}.`,
      `It merges the primitive's attributes, handlers and ref into the \`attrs\` it is given${picked}.`,
      ...(props.length
        ? [`The slot's props, passed as \`slotProps\`${required ? ", which are required" : ""}:`, ...props]
        : ["The slot takes no props beyond the `id` that tells repeated parts apart."]),
    ].join("\n\n")
    return {
      doc,
      tags: { ...own.tags, since: own.tags.since ?? owner.tags.since, category: own.tags.category ?? "Parts" },
    }
  }

  /** The props a part's `slotProps` take, each with the first sentence its own
   * comment gives, or for a prop the part reads from its parent, that comment. */
  const slotPropsOf = (property) => {
    const type = checker.getTypeOfSymbol(property)
    const [signature] = type ? checker.getSignaturesOfType(type, SignatureKind.Call) : []
    const options = signature && checker.getParameterType(signature, 2)
    const slotProps = options && checker.getPropertyOfType(checker.getNonNullableType(options), "slotProps")
    if (!slotProps) return { required: false, props: [] }
    const propsType = checker.getNonNullableType(checker.getTypeOfSymbol(slotProps))
    const props = checker
      .getPropertiesOfType(propsType)
      .filter((prop) => prop.name !== "id")
      .map((prop) => {
        const internal = checker.getJsDocTagsOfSymbol(prop).find((tag) => tag.name === "internal")
        const said = summaryOf(checker.getDocumentationCommentOfSymbol(prop).trim()) || (internal?.text ?? "").trim()
        const name = `\`${prop.name}\`${prop.flags & SymbolFlags.Optional ? "" : " (required)"}`
        return said ? `${name}: ${said}` : name
      })
    return { required: !(slotProps.flags & SymbolFlags.Optional), props }
  }

  /** What a member written `define: typeof define` holds: the declaration it names. */
  const heldBy = (property) => {
    const handle = property.declarations[0]
    const node = handle?.resolve()
    if (!node) return undefined
    const text = textOf(String(handle.path)).slice(node.pos, node.end).replace(leadingTrivia, "")
    const name = /^[\w$]+\??:\s*typeof\s+([\w$]+)\s*;?$/.exec(text.trim())?.[1]
    const found = name ? checker.resolveName(name, SymbolFlags.Value, node, true) : undefined
    return found && ours(target(found)) ? target(found) : undefined
  }

  const entry = (name, kind, declaration, { doc, tags }, members, path) =>
    compact({
      name,
      kind,
      declaration,
      summary: summaryOf(doc),
      doc,
      ...tags,
      members,
      path,
    })

  const describe = (exported, depth, prefix, maxDepth = MAX_DEPTH) => {
    const symbol = target(exported)
    const path = prefix ? `${prefix}.${exported.name}` : exported.name
    const kind = kindOf(symbol.flags)
    const own = namespaceDocOf(symbol)
    // A namespace's exports, and an object written as one (`export const WebRouter =
    // { define, layer }`, often with a namespace of types beside it).
    const exportsOf = () =>
      symbol.flags & SymbolFlags.Namespace
        ? checker.getExportsOfModule(symbol).map((member) => describe(member, depth + 1, path, maxDepth))
        : []
    const propertiesOf = () =>
      symbol.flags & SymbolFlags.Variable && /^[A-Z]/.test(exported.name) ? objectMembers(symbol, depth + 1, path) : []
    const members =
      depth >= maxDepth
        ? []
        : [...new Map([...exportsOf(), ...propertiesOf()].map((member) => [member.name, member])).values()].sort(byName)
    const declaration =
      symbol.flags & SymbolFlags.Variable || kind !== "namespace"
        ? declarationOf(symbol).replace(/\ndeclare namespace [\s\S]*$/, "")
        : ""
    return entry(exported.name, symbol.flags & SymbolFlags.Variable ? "const" : kind, declaration, own, members, path)
  }
  return { describe, declarationOf, docOf, target }
}

const byName = (a, b) => a.name.localeCompare(b.name)

/** A symbol as written to JSON: empty fields left out, and the documentation only
 * when it says more than its summary. The site's schema reads them as optional. */
function compact(symbol) {
  const written = { name: symbol.name, kind: symbol.kind, path: symbol.path }
  if (symbol.declaration) written.declaration = symbol.declaration
  if (symbol.summary) written.summary = symbol.summary
  if (symbol.doc && symbol.doc.replace(/\s+/g, " ").trim() !== symbol.summary) written.doc = symbol.doc
  for (const tag of ["since", "category", "deprecated"]) if (symbol[tag]) written[tag] = symbol[tag]
  if (symbol.examples?.length) written.examples = symbol.examples
  if (symbol.internal) written.internal = true
  if (symbol.members?.length) written.members = symbol.members
  return written
}

/** The router's journal events: each `Schema.TaggedStruct` of the event module, with
 * the fields it adds to the envelope every event shares. */
function journalEvents(checker, reader, moduleSymbol) {
  const journal = checker.getExportsOfModule(moduleSymbol).find((symbol) => symbol.name === "Journal")
  if (!journal) return []
  const envelope = new Set(["_tag", "seq", "at", "operationId", "parentIds", "traceId", "spanId", "origin"])
  const events = []
  for (const exported of checker.getExportsOfModule(reader.target(journal))) {
    const symbol = reader.target(exported)
    if (!(symbol.flags & SymbolFlags.Variable)) continue
    const declaration = reader.declarationOf(symbol)
    if (!declaration.includes(`TaggedStruct<"${exported.name}",`)) continue
    const type = checker.getTypeOfSymbol(symbol)
    const fields = type && checker.getPropertyOfType(type, "fields")
    const fieldsType = fields && checker.getTypeOfSymbol(fields)
    const members = fieldsType
      ? checker
          .getPropertiesOfType(fieldsType)
          .filter((field) => !envelope.has(field.name))
          .map((field) =>
            compact({
              name: field.name,
              kind: "field",
              declaration: reader.declarationOf(field).replace(/;$/, ""),
              summary: summaryOf(checker.getDocumentationCommentOfSymbol(field)),
              doc: checker.getDocumentationCommentOfSymbol(field).trim(),
              path: `${exported.name}.${field.name}`,
            }),
          )
      : []
    const { doc, tags } = reader.docOf(symbol)
    events.push(
      compact({
        name: exported.name,
        kind: "event",
        declaration: "",
        summary: summaryOf(doc),
        doc,
        ...tags,
        category: tags.category ?? "Journal events",
        members,
        path: `Journal.${exported.name}`,
      }),
    )
  }
  return events.sort(byName)
}

/** What a public export lacks: a summary, `@since`, `@category`. Namespace members
 * count too, internals do not. */
function gaps(pkg, module, symbols) {
  const found = []
  const visit = (symbol) => {
    if (symbol.internal) return
    const missing = [!symbol.summary && "summary", !symbol.since && "since", !symbol.category && "category"].filter(
      Boolean,
    )
    if (missing.length) found.push(`${pkg}/${module}#${symbol.path}: ${missing.join(", ")}`)
    for (const member of symbol.members ?? []) visit(member)
  }
  for (const symbol of symbols) visit(symbol)
  return found
}

/** Each example must stand on its own when copied from the reference. */
async function checkExamples(modules) {
  const examples = new Map()
  const collect = (prefix, symbols) => {
    for (const symbol of symbols) {
      if (symbol.internal) continue
      for (const [index, code] of (symbol.examples ?? []).entries()) {
        examples.set(code, `${prefix}-${symbol.path}-${index + 1}.ts`)
      }
      if (symbol.members) collect(prefix, symbol.members)
    }
  }
  for (const { pkg, module, symbols } of modules) collect(`${pkg}-${module}`, symbols)
  if (!examples.size) throw new Error("No API examples found in the installed declarations")
  const dir = await mkdtemp(join(root, "node_modules/.cache/api-docs/examples-"))
  try {
    for (const [code, file] of examples) await writeFile(join(dir, file), code + "\n")
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: join(root, "tsconfig.json"),
        include: ["*.ts"],
      }),
    )
    const tsc = join(dirname(require.resolve("typescript/package.json")), "bin/tsc")
    execFileSync(process.execPath, [tsc, "--project", dir], { cwd: root, stdio: "inherit" })
    console.log(`Compiled ${examples.size} distinct API examples.`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const entries = await entryPoints()
const config = await project(entries)
const api = new API({ cwd: root })
const modules = []
const problems = []
try {
  const snapshot = api.updateSnapshot({ openProjects: [config] })
  const { program, checker } = snapshot.getProject(config)
  const files = new Map()
  for (const name of program.getSourceFileNames()) {
    const source = program.getSourceFile(name)
    if (source) files.set(String(source.path), source.text)
  }
  const reader = makeReader(checker, files)
  for (const entry of entries) {
    const source = program.getSourceFile(entry.file)
    const moduleSymbol = source && checker.getSymbolAtLocation(source)
    if (!moduleSymbol) throw new Error(`No module symbol for ${entry.specifier}`)
    // The UI index re-exports every control, each of which has a page of its own.
    const depth = entry.pkg === "ui" && entry.module === "index" ? 0 : MAX_DEPTH
    const symbols = checker
      .getExportsOfModule(moduleSymbol)
      .map((symbol) => reader.describe(symbol, 0, "", depth))
      .sort(byName)
    const doc = moduleComment(source.text)
    modules.push({
      pkg: entry.pkg,
      module: entry.module,
      specifier: entry.specifier,
      summary: summaryOf(doc),
      doc,
      symbols,
    })
    problems.push(...gaps(entry.pkg, entry.module, symbols))
    if (entry.pkg === "core" && entry.module === "index") {
      const events = journalEvents(checker, reader, moduleSymbol)
      if (!events.length) throw new Error("No journal events found in the core declarations")
      for (const event of events) {
        for (const field of event.members ?? []) {
          if (!field.summary) problems.push(`core/journal-events#${field.path}: summary`)
        }
      }
      modules.push({
        pkg: "core",
        module: "journal-events",
        specifier: "@adeptus/core",
        summary: "The events the router writes to its journal, which DevTools, the MCP tools and Replay read.",
        doc: "The events the router writes to its journal, which DevTools, the MCP tools and Replay read. Every event also carries the envelope fields `seq` and `at` (its order and time in the journal) and, when known, `operationId`, `parentIds`, `traceId`, `spanId` and `origin` (`client` or `server`). `Journal.RouterEvent` is their union.",
        symbols: events,
      })
    }
  }
} finally {
  api.close()
}

const count = (symbols) => symbols.reduce((total, symbol) => total + 1 + count(symbol.members ?? []), 0)

if (mode === "write") {
  await rm(output, { recursive: true, force: true })
  for (const module of modules) {
    const file = join(output, module.pkg, module.module + ".json")
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(module) + "\n")
  }
  const index = modules.map(({ pkg, module, specifier, summary, symbols }) => ({
    pkg,
    module,
    specifier,
    summary,
    symbols: count(symbols),
  }))
  await writeFile(join(output, "index.json"), JSON.stringify(index, null, 2) + "\n")
  console.log(
    `Wrote ${modules.length} API modules with ${index.reduce((total, module) => total + module.symbols, 0)} symbols to ${relative(root, output)}`,
  )
} else if (mode === "write-baseline") {
  await writeFile(
    baselineFile,
    JSON.stringify(
      problems.toSorted((a, b) => a.localeCompare(b)),
      null,
      2,
    ) + "\n",
  )
  console.log(`Recorded ${problems.length} undocumented exports in ${relative(root, baselineFile)}`)
} else {
  const baseline = new Set(JSON.parse(await readFile(baselineFile, "utf8")))
  const fresh = problems.filter((problem) => !baseline.has(problem))
  const current = new Set(problems)
  const fixed = [...baseline].filter((problem) => !current.has(problem))
  if (fresh.length) {
    console.error(
      `${fresh.length} public exports lack a summary, @since or @category:\n` +
        fresh.map((line) => "  " + line).join("\n"),
    )
    console.error("Document them with a TSDoc summary, @since and @category. The baseline only lists older gaps.")
  }
  if (fixed.length) {
    console.error(
      `${fixed.length} baseline entries are fixed or gone. Shrink the baseline with node scripts/api-docs.mjs --write-baseline:\n` +
        fixed
          .slice(0, 20)
          .map((line) => "  " + line)
          .join("\n") +
        (fixed.length > 20 ? "\n  …" : ""),
    )
  }
  if (fresh.length || fixed.length) process.exit(1)
  await checkExamples(modules)
  console.log(`API docs: ${problems.length} known gaps, none new.`)
}
