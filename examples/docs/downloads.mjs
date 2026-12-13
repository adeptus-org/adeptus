// Package the same public build the site uses, even when the docs are installed
// outside the workspace. Never run a package's lifecycle scripts while packing.
import { execFileSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const docs = dirname(fileURLToPath(import.meta.url))
const installed = (name) => resolve(dirname(fileURLToPath(import.meta.resolve(name))), "..")
const downloads = join(docs, "public/downloads")
const temporary = await mkdtemp(join(tmpdir(), "adeptus-starter-"))

function pack(cwd) {
  return execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--workspaces=false", "--silent", "--pack-destination", downloads],
    {
      cwd,
      encoding: "utf8",
    },
  ).trim()
}

try {
  await mkdir(downloads, { recursive: true })
  const archive = pack(installed("@adeptus/core"))
  pack(installed("@adeptus/ui"))
  pack(installed("@adeptus/devtools"))
  const starter = join(temporary, "starter")
  await cp(join(docs, "starter"), starter, {
    recursive: true,
    filter: (path) => !["node_modules", "dist"].includes(basename(path)),
  })
  const manifest = JSON.parse(await readFile(join(starter, "package.json"), "utf8"))
  if (manifest.dependencies["@adeptus/core"] !== "file:./" + archive) throw new Error("Update the starter to use " + archive)
  await cp(join(downloads, archive), join(starter, archive))
  console.log("Generated", archive, "and", pack(starter))
} finally {
  await rm(temporary, { recursive: true, force: true })
}
