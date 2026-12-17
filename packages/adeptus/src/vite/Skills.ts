import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, symlinkSync } from "node:fs"
import { dirname, join, relative } from "node:path"

/** Resolve from the application, including packages hoisted to a workspace root.
 * Keep the logical node_modules path so a package manager can retarget its links. */
function installed(root: string, name: string) {
  for (let folder = root; ; folder = dirname(folder)) {
    const pkg = join(folder, "node_modules", "@adeptus", name)
    if (existsSync(join(pkg, "package.json"))) return join(pkg, "skills")
    if (dirname(folder) === folder) break
  }
  return undefined
}

export function linkSkills(root: string) {
  if (!existsSync(join(root, "package.json"))) throw new Error("Run adeptus init in the project with package.json.")
  const core = installed(root, "core")
  if (!core || !existsSync(join(core, "adeptus-core", "SKILL.md")))
    throw new Error("Install @adeptus/core in this project first.")
  const skills = [core, installed(root, "ui")].flatMap((dir) => {
    if (!dir || !existsSync(dir)) return []
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const source = join(dir, entry.name)
      return entry.isDirectory() && /^adeptus-[a-z0-9-]+$/.test(entry.name) && existsSync(join(source, "SKILL.md"))
        ? [{ name: entry.name, source }]
        : []
    })
  })
  const messages: string[] = []
  for (const agent of [".agents", ".claude"]) {
    const folder = join(root, agent, "skills")
    if (
      [join(root, agent), folder].some((path) => {
        const existing = lstatSync(path, { throwIfNoEntry: false })
        return existing && !existing.isDirectory()
      })
    ) {
      messages.push("Skipped " + relative(root, folder) + " (linked or not a directory)")
      continue
    }
    mkdirSync(folder, { recursive: true })
    for (const { name, source } of skills) {
      const link = join(folder, name)
      const existing = lstatSync(link, { throwIfNoEntry: false })
      if (existing) {
        if (!existing.isSymbolicLink() || !existsSync(link) || realpathSync(link) !== realpathSync(source))
          messages.push("Kept existing " + relative(root, link))
        continue
      }
      if (process.platform === "win32") symlinkSync(source, link, "junction")
      else symlinkSync(relative(dirname(link), source), link, "dir")
      messages.push("Linked " + relative(root, link))
    }
  }
  return messages
}
