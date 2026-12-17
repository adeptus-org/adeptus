import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { linkSkills } from "../../src/vite/Skills"

const roots: string[] = []
afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})
function project() {
  const root = mkdtempSync(join(tmpdir(), "adeptus skills "))
  roots.push(root)
  const app = join(root, "apps", "site")
  mkdirSync(app, { recursive: true })
  writeFileSync(join(app, "package.json"), "{}")
  const install = (name: string) => {
    const pkg = join(root, "node_modules", "@adeptus", name)
    const skill = join(pkg, "skills", "adeptus-" + name)
    mkdirSync(skill, { recursive: true })
    writeFileSync(join(pkg, "package.json"), "{}")
    writeFileSync(join(skill, "SKILL.md"), name)
    return skill
  }
  return { app, root, install }
}
it("links hoisted packages once, following updates and picking up a later UI install", () => {
  const { app, install } = project()
  const core = install("core")
  expect(linkSkills(app)).toHaveLength(2)
  expect(linkSkills(app)).toEqual([])
  writeFileSync(join(core, "SKILL.md"), "updated")
  const ui = install("ui")
  expect(linkSkills(app)).toHaveLength(2)
  for (const agent of [".agents", ".claude"]) {
    const dir = join(app, agent, "skills")
    expect(readFileSync(join(dir, "adeptus-core", "SKILL.md"), "utf8")).toBe("updated")
    expect(realpathSync(join(dir, "adeptus-ui"))).toBe(realpathSync(ui))
  }
})
it("preserves custom skills, broken links, and agent instructions", () => {
  const { app, root, install } = project()
  install("core")
  install("ui")
  const folder = join(app, ".agents", "skills")
  mkdirSync(join(folder, "adeptus-core"), { recursive: true })
  const custom = join(folder, "adeptus-core", "SKILL.md")
  writeFileSync(custom, "custom")
  const broken = join(folder, "adeptus-ui")
  symlinkSync(join(root, "missing"), broken, process.platform === "win32" ? "junction" : "dir")
  const guide = join(app, "AGENTS.md")
  writeFileSync(guide, "keep")
  expect(linkSkills(app).filter((m) => m.startsWith("Kept"))).toHaveLength(2)
  expect(readFileSync(custom, "utf8")).toBe("custom")
  expect(lstatSync(broken).isSymbolicLink()).toBe(true)
  expect(existsSync(broken)).toBe(false)
  expect(readFileSync(guide, "utf8")).toBe("keep")
})
it("skips linked agent folders and never writes through them", () => {
  const { app, root, install } = project()
  install("core")
  symlinkSync(root, join(app, ".agents"), process.platform === "win32" ? "junction" : "dir")
  expect(linkSkills(app).some((m) => m.startsWith("Skipped"))).toBe(true)
  expect(existsSync(join(root, "skills"))).toBe(false)
})
it("requires the project and the installed core guide before writing anything", () => {
  const { app, root } = project()
  expect(() => linkSkills(root)).toThrow("package.json")
  expect(() => linkSkills(app)).toThrow("Install @adeptus/core")
  expect(existsSync(join(app, ".agents"))).toBe(false)
})

it("retargets owned links when a nearer copy appears or disappears", () => {
  const { app, install } = project()
  const hoisted = install("core")
  linkSkills(app)
  const local = join(app, "node_modules", "@adeptus", "core")
  const localSkill = join(local, "skills", "adeptus-core")
  mkdirSync(localSkill, { recursive: true })
  writeFileSync(join(local, "package.json"), "{}")
  writeFileSync(join(localSkill, "SKILL.md"), "local")
  const links = [".agents", ".claude"].map((agent) => join(app, agent, "skills", "adeptus-core"))
  linkSkills(app)
  for (const link of links) expect(realpathSync(link)).toBe(realpathSync(localSkill))
  rmSync(local, { recursive: true })
  linkSkills(app)
  for (const link of links) expect(realpathSync(link)).toBe(realpathSync(hoisted))
  expect(linkSkills(app)).toEqual([])
})

it("does not claim a skill replaced by the user", () => {
  const { root, app, install } = project()
  install("core")
  linkSkills(app)
  const link = join(app, ".agents", "skills", "adeptus-core")
  unlinkSync(link)
  symlinkSync(root, link, process.platform === "win32" ? "junction" : "dir")
  linkSkills(app)
  expect(realpathSync(link)).toBe(realpathSync(root))
})

it("removes obsolete managed skills and records in both agent directories", () => {
  const { app, install } = project()
  install("core")
  const ui = install("ui")
  linkSkills(app)
  rmSync(join(ui, "..", ".."), { recursive: true })
  linkSkills(app)
  for (const agent of [".agents", ".claude"]) {
    const folder = join(app, agent, "skills")
    for (const name of ["adeptus-ui", ".adeptus-ui.target"]) {
      expect(lstatSync(join(folder, name), { throwIfNoEntry: false })).toBeUndefined()
    }
    expect(existsSync(join(folder, "adeptus-core", "SKILL.md"))).toBe(true)
  }
  expect(linkSkills(app)).toEqual([])
})

it("preserves user replacements when a skill disappears", () => {
  const { app, root, install } = project()
  install("core")
  const ui = install("ui")
  linkSkills(app)
  const custom = join(app, ".agents", "skills", "adeptus-ui")
  const directory = join(app, ".claude", "skills", "adeptus-ui")
  unlinkSync(custom)
  unlinkSync(directory)
  symlinkSync(root, custom, process.platform === "win32" ? "junction" : "dir")
  mkdirSync(directory)
  rmSync(ui, { recursive: true })
  linkSkills(app)
  expect(realpathSync(custom)).toBe(realpathSync(root))
  expect(lstatSync(directory).isDirectory()).toBe(true)
})
