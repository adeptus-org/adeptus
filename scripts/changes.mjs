// Change files: each pull request that changes a published package adds one to
// .changes/, and the release pull request turns them into a version and a changelog
// entry. See .changes/README.md for the format.
//
//   node scripts/changes.mjs check     a pull request: changed packages need a change file
//   node scripts/changes.mjs status    JSON: the version, whether it is tagged or was bumped, pending files
//   node scripts/changes.mjs version   apply the pending files; prints the new changelog section
import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const directory = ".changes"
export const bumps = ["patch", "minor", "major"]
// Keep a Changelog's order, then the one this changelog adds for open problems.
export const sections = ["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security", "Known issues"]
export const packages = ["@adeptus/core", "@adeptus/ui", "@adeptus/devtools", "create-adeptus"]
// A pull request with this label changes no published behavior (a refactor, a test).
export const skipLabel = "no-change-file"
export const releaseBranch = "release/next"

/** A change file: front matter with `bump` and `section`, then the changelog entry. */
export function parseChange(name, text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text)
  if (match === null) throw new Error(`${name}: start with front matter between --- lines`)
  const fields = Object.fromEntries(
    match[1]
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => {
        const field = /^(\w+):\s*(.+?)\s*$/.exec(line)
        if (field === null) throw new Error(`${name}: cannot read "${line}" in its front matter`)
        return [field[1], field[2]]
      }),
  )
  const { bump, section } = fields
  if (!bumps.includes(bump)) throw new Error(`${name}: bump is one of ${bumps.join(", ")}`)
  if (!sections.includes(section)) throw new Error(`${name}: section is one of ${sections.join(", ")}`)
  const body = match[2].trim()
  if (body === "") throw new Error(`${name}: write the changelog entry after the front matter`)
  return { name, bump, section, body }
}

/** The version after the largest of the bumps. */
export function nextVersion(version, changeBumps) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (parts === null) throw new Error(`Cannot bump ${version}: it is not a stable version`)
  const [major, minor, patch] = parts.slice(1).map(Number)
  const largest = Math.max(...changeBumps.map((bump) => bumps.indexOf(bump)))
  if (largest === 2) return `${major + 1}.0.0`
  if (largest === 1) return `${major}.${minor + 1}.0`
  if (largest === 0) return `${major}.${minor}.${patch + 1}`
  throw new Error("No changes to release")
}

/** An entry as a list item: a body that is already a list is kept as it is. */
const asItem = (body) => (body.startsWith("- ") ? body : "- " + body.replaceAll(/\n(?!\n|$)/g, "\n  "))

/** Splits the text under a version heading into its `###` sections. */
function readSections(text) {
  const found = new Map()
  const leading = []
  let current = leading
  for (const line of text.split("\n")) {
    const heading = /^### (.+)$/.exec(line)
    if (heading !== null) {
      current = found.get(heading[1]) ?? []
      found.set(heading[1], current)
    } else current.push(line)
  }
  return { leading: leading.join("\n").trim(), found }
}

/**
 * Moves the Unreleased entries and the change files under a new version heading,
 * one section each, and points the compare links at the new tag.
 * Returns the changelog and the new version's section.
 */
export function releaseChangelog(changelog, previous, version, date, changes) {
  const start = changelog.indexOf("## [Unreleased]\n")
  if (start === -1) throw new Error("CHANGELOG.md has no ## [Unreleased] heading")
  const bodyStart = start + "## [Unreleased]\n".length
  const next = changelog.indexOf("\n## [", bodyStart)
  const end = next === -1 ? changelog.length : next + 1
  const { leading, found } = readSections(changelog.slice(bodyStart, end))
  for (const change of changes) {
    const entries = found.get(change.section) ?? []
    found.set(change.section, entries)
    while (entries.at(-1)?.trim() === "") entries.pop()
    entries.push(asItem(change.body))
  }
  const order = [...sections, ...[...found.keys()].filter((name) => !sections.includes(name))]
  const parts = [
    leading,
    ...order.flatMap((name) => {
      const entries = (found.get(name) ?? []).join("\n").trim()
      return entries === "" ? [] : [`### ${name}\n\n${entries}`]
    }),
  ].filter((part) => part !== "")
  const section = `## [${version}] - ${date}\n\n${parts.join("\n\n")}\n`
  const unreleased = `[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v${previous}...HEAD`
  if (!changelog.includes(unreleased)) throw new Error(`CHANGELOG.md has no "${unreleased}" link`)
  const updated =
    changelog.slice(0, bodyStart) +
    "\n" +
    section +
    "\n" +
    changelog
      .slice(end)
      .replace(
        unreleased,
        `[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v${version}...HEAD\n` +
          `[${version}]: https://github.com/adeptus-org/adeptus/compare/v${previous}...v${version}`,
      )
  return { changelog: updated, section }
}

/** A manifest with the lockstep version and the framework ranges moved to `version`. */
export function bumpManifest(manifest, previous, version) {
  const next = structuredClone(manifest)
  if (next.version === previous) next.version = version
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const name of packages) {
      if (next[field]?.[name] === previous) next[field][name] = version
    }
  }
  return next
}

/** Text that names the released version: install commands, archive names, the site's badge. */
export function bumpText(text, previous, version) {
  const escaped = previous.replaceAll(".", "\\.")
  return text
    .replaceAll(new RegExp(`(@adeptus/(?:core|ui|devtools)@|create-adeptus@)${escaped}\\b`, "g"), `$1${version}`)
    .replaceAll(new RegExp(`(adeptus-(?:core|ui|devtools)-)${escaped}(\\.tgz)`, "g"), `$1${version}$2`)
    .replaceAll(`"v${previous}"`, `"v${version}"`)
}

/** Whether a changed path ships in a published package (its tests do not). */
export const shipsInPackage = (path) => /^packages\/[^/]+\//.test(path) && !/^packages\/[^/]+\/test\//.test(path)

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
const lines = (text) => text.split("\n").filter((line) => line !== "")

function pendingChanges() {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort()
    .map((name) => parseChange(name, readFileSync(join(directory, name), "utf8")))
}

const rootManifest = () => JSON.parse(readFileSync("package.json", "utf8"))

function check() {
  const base = process.env.BASE
  if (base === undefined || base === "") throw new Error("Set BASE to the commit the pull request merges into")
  const pending = pendingChanges()
  console.log(`${pending.length} change file(s) read without errors`)
  if (process.env.HEAD_REF === releaseBranch) return
  const labels = JSON.parse(process.env.LABELS ?? "[]")
  if (labels.includes(skipLabel)) {
    console.log(`Labelled ${skipLabel}: no change file needed`)
    return
  }
  const changed = lines(git("diff", "--name-only", "--diff-filter=d", base, "HEAD"))
  const shipped = changed.filter(shipsInPackage)
  if (shipped.length === 0) {
    console.log("No published package changes")
    return
  }
  const added = lines(git("diff", "--name-only", "--diff-filter=A", base, "HEAD", "--", directory)).filter(
    (path) => path !== `${directory}/README.md`,
  )
  if (added.length > 0) {
    console.log("Change files:", added.join(", "))
    return
  }
  console.error(`These paths ship in a published package:\n  ${shipped.join("\n  ")}`)
  console.error(
    `Add a change file to ${directory}/ (see ${directory}/README.md), or label the pull request ${skipLabel} if users see no difference.`,
  )
  process.exitCode = 1
}

// BEFORE is the commit main was at before the push: `bumped` says whether the push
// changed the version, as merging a release pull request does.
function status() {
  const { version } = rootManifest()
  const tagged = git("tag", "--list", `v${version}`) !== ""
  const before = process.env.BEFORE ?? ""
  const previous = /^0*$/.test(before) ? version : JSON.parse(git("show", `${before}:package.json`)).version
  console.log(JSON.stringify({ version, tagged, bumped: previous !== version, pending: pendingChanges().length }))
}

function version() {
  const changes = pendingChanges()
  const previous = rootManifest().version
  const next = nextVersion(
    previous,
    changes.map((change) => change.bump),
  )
  for (const path of lines(git("ls-files", "*package.json"))) {
    const manifest = JSON.parse(readFileSync(path, "utf8"))
    const bumped = bumpManifest(manifest, previous, next)
    if (JSON.stringify(bumped) !== JSON.stringify(manifest)) writeFileSync(path, JSON.stringify(bumped, null, 2) + "\n")
  }
  for (const path of lines(git("ls-files", "*.md", "*.ts", "*.mjs"))) {
    if (path === "CHANGELOG.md" || path.startsWith(`${directory}/`)) continue
    const text = readFileSync(path, "utf8")
    const bumped = bumpText(text, previous, next)
    if (bumped !== text) writeFileSync(path, bumped)
  }
  const date = new Date().toISOString().slice(0, 10)
  const { changelog, section } = releaseChangelog(readFileSync("CHANGELOG.md", "utf8"), previous, next, date, changes)
  writeFileSync("CHANGELOG.md", changelog)
  for (const change of changes) rmSync(join(directory, change.name))
  execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], {
    stdio: ["ignore", "ignore", "inherit"],
  })
  console.log(section)
}

if (import.meta.main) {
  const commands = { check, status, version }
  const command = commands[process.argv[2]]
  if (command === undefined) throw new Error("Run with check, status or version")
  command()
}
