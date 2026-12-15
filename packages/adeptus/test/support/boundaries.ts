import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseSync, Visitor } from "vite-plus"
import { Context } from "effect"

// What tells a package's internal pieces apart: the modules of a folder that declare a
// service, and the modules that import how one is built (a builder) instead of its tag.

export const src = resolve(dirname(fileURLToPath(import.meta.url)), "../../src")

export const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(dir, name))

/** The modules of a folder that are pieces: those that declare a service. */
export const piecesIn = (dir: string): ReadonlySet<string> =>
  new Set(
    filesIn(dir).filter((file) => /extends (?:\/\*#__PURE__\*\/ )?Context\.Service</.test(readFileSync(file, "utf8"))),
  )

interface Imported {
  readonly from: string
  /** The names imported by value; "*" for a namespace imported by value. */
  readonly values: ReadonlyArray<string>
}

const importsOf = (file: string): ReadonlyArray<Imported> => {
  const found: Array<Imported> = []
  new Visitor({
    ImportDeclaration: (node) => {
      const values =
        node.importKind === "type"
          ? []
          : node.specifiers.flatMap((specifier) => {
              if (specifier.type === "ImportNamespaceSpecifier") return ["*"]
              if (specifier.type === "ImportDefaultSpecifier") return ["default"]
              if (specifier.importKind === "type") return []
              return [
                specifier.imported.type === "Identifier" ? specifier.imported.name : String(specifier.imported.value),
              ]
            })
      found.push({ from: node.source.value, values })
    },
  }).visit(parseSync(file, readFileSync(file, "utf8")).program)
  return found
}

const target = (file: string, specifier: string) => {
  const path = resolve(dirname(file), specifier)
  return path.endsWith(".ts") ? path : `${path}.ts`
}

/** The modules a module imports from inside the package, types included. */
export const localImportsOf = (file: string): ReadonlyArray<string> =>
  importsOf(file)
    .filter(({ from }) => from.startsWith("."))
    .map(({ from }) => target(file, from))

/** The modules a module depends on inside the package: what it imports, and what it
 * exports again from another module (`export … from`), types included. */
export const localDependenciesOf = (file: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  const from = (source: { readonly value: string } | null) => {
    if (source !== null && source.value.startsWith(".")) found.push(target(file, source.value))
  }
  new Visitor({
    ImportDeclaration: (node) => from(node.source),
    ExportAllDeclaration: (node) => from(node.source),
    ExportNamedDeclaration: (node) => from(node.source),
  }).visit(parseSync(file, readFileSync(file, "utf8")).program)
  return found
}

/** Every name a module's code says: its identifiers, not its comments or its strings,
 * nor the keys of what it reads or writes (`{ document: true }`, `window.localStorage`). */
export const namesIn = (file: string): ReadonlySet<string> => {
  const said: Array<{ readonly name: string; readonly start: number }> = []
  const keys = new Set<number>()
  const key = (node: { readonly type: string; readonly start: number }, computed: boolean) => {
    if (!computed && node.type === "Identifier") keys.add(node.start)
  }
  new Visitor({
    Identifier: (node) => {
      said.push({ name: node.name, start: node.start })
    },
    Property: (node) => key(node.key, node.computed),
    MemberExpression: (node) => key(node.property, node.computed),
    TSPropertySignature: (node) => key(node.key, node.computed),
    PropertyDefinition: (node) => key(node.key, node.computed),
    MethodDefinition: (node) => key(node.key, node.computed),
  }).visit(parseSync(file, readFileSync(file, "utf8")).program)
  return new Set(said.filter(({ start }) => !keys.has(start)).map(({ name }) => name))
}

/** Every import, outside the roots, of how a piece is built: its builders, or the
 * whole module by value. */
export const breaches = (pieces: ReadonlySet<string>, roots: ReadonlySet<string>, builders: ReadonlySet<string>) =>
  filesIn(src)
    .filter((file) => !roots.has(file))
    .flatMap((file) =>
      importsOf(file)
        .filter(({ from }) => from.startsWith("."))
        .filter(({ from }) => pieces.has(target(file, from)))
        .flatMap(({ from, values }) =>
          values
            .filter((name) => name === "*" || builders.has(name))
            .map((name) => `${relative(src, file)} → ${name} of ${from}`),
        ),
    )

/** The package's entry points, as an app imports them. */
const entries = [
  "index.ts",
  "web/index.ts",
  "web/advanced.ts",
  "server/index.ts",
  "navigation/index.ts",
  "advanced.ts",
  "cache/index.ts",
  "renderer/index.ts",
  "internal.ts",
]

/** The keys of the services the package exports under a prefix, one level into namespaces. */
export const exportedKeys = async (prefix: string) => {
  const exported = await Promise.all(
    entries.map(async (entry) => Object.values((await import(join(src, entry))) as Record<string, unknown>)),
  )
  const values = exported
    .flat()
    .flatMap((value) => (typeof value === "object" && value !== null ? [value, ...Object.values(value)] : [value]))
  return values.flatMap((value) => (Context.isKey(value) && value.key.startsWith(prefix) ? [value.key] : []))
}

/** The keys of the services the pieces declare. */
export const declaredKeys = async (pieces: ReadonlySet<string>) => {
  const modules = await Promise.all(
    [...pieces].map(async (file) => Object.values((await import(file)) as Record<string, unknown>)),
  )
  return modules.flat().flatMap((value) => (Context.isKey(value) ? [value.key] : []))
}
