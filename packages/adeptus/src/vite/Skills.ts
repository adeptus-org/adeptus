import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  symlinkSync,
} from "node:fs"
import { dirname, join, relative, toNamespacedPath } from "node:path"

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

// Compare the recorded link text, even if its destination is now missing.
// A matching live destination alone does not prove that we created the link.
function ensureLink(folder: string, name: string, source: string) {
  const link = join(folder, name)
  const record = join(folder, "." + name + ".target")
  const target = process.platform === "win32" ? source : relative(folder, source)
  const file = lstatSync(record, { throwIfNoEntry: false })
  const existing = lstatSync(link, { throwIfNoEntry: false })
  const previous = file?.isFile() ? readFileSync(record, "utf8") : undefined
  if (file && !previous?.startsWith("adeptus init\n")) return "Kept existing"
  if (existing) {
    if (!existing.isSymbolicLink()) return "Kept existing"
    const current = readlinkSync(link)
    if (current === target || (process.platform === "win32" && current === toNamespacedPath(source))) return
    if (previous !== "adeptus init\n" + current) return "Kept existing"
    unlinkSync(link)
  }
  if (process.platform === "win32") symlinkSync(target, link, "junction")
  else symlinkSync(target, link, "dir")
  if (file) unlinkSync(record)
  writeFileSync(record, "adeptus init\n" + readlinkSync(link), { flag: "wx" })
  return existing ? "Updated" : "Linked"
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
  const active = new Set(skills.map(({ name }) => name))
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
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const name = /^\.(adeptus-[a-z0-9-]+)\.target$/.exec(entry.name)?.[1]
      if (!name || active.has(name) || !entry.isFile()) continue
      const record = join(folder, entry.name)
      const link = join(folder, name)
      const previous = readFileSync(record, "utf8")
      if (!previous.startsWith("adeptus init\n")) continue
      const existing = lstatSync(link, { throwIfNoEntry: false })
      if (existing) {
        if (!existing.isSymbolicLink() || previous !== "adeptus init\n" + readlinkSync(link)) continue
        unlinkSync(link)
        messages.push("Removed " + relative(root, link))
      }
      unlinkSync(record)
    }
    for (const { name, source } of skills) {
      const result = ensureLink(folder, name, source)
      if (result) messages.push(result + " " + relative(root, join(folder, name)))
    }
  }
  return messages
}
