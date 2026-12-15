import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import manifest from "../package.json" with { type: "json" }
import { npmSync } from "./npm.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const packages = ["@adeptus/core", "@adeptus/ui", "@adeptus/devtools", "create-adeptus"]

export function releaseArchives(directory) {
  return Object.fromEntries(
    packages.map((name) => {
      const filename = name.replace(/^@/, "").replace("/", "-") + "-" + manifest.version + ".tgz"
      return [name, resolve(directory, filename)]
    }),
  )
}

// Build once before packing. Every consumer installs the same public files.
export function packRelease(directory) {
  mkdirSync(directory, { recursive: true })
  return Object.fromEntries(
    packages.map((name) => {
      const filename = npmSync(
        ["pack", "--workspace", name, "--silent", "--ignore-scripts", "--pack-destination", directory],
        { cwd: root, encoding: "utf8" },
      ).trim()
      return [name, join(directory, filename)]
    }),
  )
}

if (import.meta.main) {
  const packages = packRelease(resolve(root, "dist/release"))
  console.log(Object.values(packages).join("\n"))
}
