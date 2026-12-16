import { posix, relative, resolve } from "node:path"
import { normalizePath, parseSync } from "vite-plus"
import type { Plugin } from "vite/rolldown"

function* localNamespaces(id: string, code: string) {
  if (!id.endsWith(".ts") || id.endsWith(".d.ts") || !code.includes("*")) return
  for (const { entries } of parseSync(id, code).module.staticExports) {
    for (const { importName, moduleRequest, isType } of entries) {
      if (!isType && importName.kind === "All" && moduleRequest?.value.startsWith(".")) yield moduleRequest.value
    }
  }
}

/** Preserve local `export * as` in unbundled ESM packages. Rolldown otherwise
 * emits a table of getters that makes the consumer retain unused members.
 * Named entries can move, while other modules keep their path under src/. */
export function preserveNamespaces(root: string, entries: Record<string, string>): Plugin {
  const src = resolve(root, "src")
  const outputs = new Map<string, string>()
  const links = new Map<string, Map<string, string>>()
  const output = (file: string) => outputs.get(file) ?? normalizePath(relative(src, file)).replace(/\.ts$/, "")

  return {
    name: "preserve-namespace-exports",
    buildStart() {
      outputs.clear()
      links.clear()
      for (const [name, path] of Object.entries(entries)) outputs.set(resolve(root, path), name)
    },
    async transform(code, id) {
      const namespaces = new Map<string, string>()
      for (const source of localNamespaces(id, code)) {
        const target = await this.resolve(source, id)
        if (!target || target.external || !target.id.endsWith(".ts")) continue
        const file = resolve(target.id)
        const name = output(file)
        if (name.startsWith("../") || posix.isAbsolute(name)) continue
        if (!outputs.has(file)) {
          this.emitFile({ type: "chunk", id: target.id, name, preserveSignature: "strict" })
          outputs.set(file, name)
        }
        const path = posix.relative(posix.dirname(output(resolve(id))), name + ".js")
        namespaces.set(source, path.startsWith("../") ? path : "./" + path)
      }
      if (namespaces.size) links.set(id, namespaces)
    },
    resolveId(source, importer) {
      // Leave the relative import intact. Its target ships in this same package.
      const id = importer && links.get(importer)?.get(source)
      if (id) return { id, external: "absolute" }
    },
  }
}
