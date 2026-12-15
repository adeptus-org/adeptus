// Package the same public build the site uses, even when the docs are installed
// outside the workspace, for readers who install without the npm registry
// (`npm create adeptus -- --core ./adeptus-core-<version>.tgz`). Never run a
// package's lifecycle scripts while packing.
import { execFileSync } from "node:child_process"
import { mkdir, readdir, rm } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const docs = dirname(fileURLToPath(import.meta.url))
const installed = (name) => resolve(dirname(fileURLToPath(import.meta.resolve(name))), "..")
const downloads = join(docs, "public/downloads")

function pack(cwd) {
  return execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--workspaces=false", "--silent", "--pack-destination", downloads],
    { cwd, encoding: "utf8" },
  ).trim()
}

await mkdir(downloads, { recursive: true })
const current = new Set(["@adeptus/core", "@adeptus/ui", "@adeptus/devtools"].map((name) => pack(installed(name))))
for (const file of await readdir(downloads)) {
  if (/^(adeptus-(core|ui|devtools)|trail-notes)-\d+\.\d+\.\d+\.tgz$/.test(file) && !current.has(file)) {
    await rm(join(downloads, file))
  }
}
console.log("Generated", [...current].join(", "))
