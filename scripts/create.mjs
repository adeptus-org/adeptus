// Local equivalent of npm create adeptus while the packages are distributed privately.
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const temp = mkdtempSync(join(tmpdir(), "adeptus-create-"))
try {
  // The generator finds the @adeptus/ui and @adeptus/devtools archives next to the core one.
  const [core] = ["@adeptus/core", "@adeptus/ui", "@adeptus/devtools"].map((name) =>
    execFileSync("npm", ["pack", "--workspace", name, "--ignore-scripts", "--silent", "--pack-destination", temp], {
      encoding: "utf8",
    }).trim(),
  )
  const create = fileURLToPath(new URL("../packages/create-adeptus/index.mjs", import.meta.url))
  execFileSync(process.execPath, [create, ...process.argv.slice(2), "--core", join(temp, core)], { stdio: "inherit" })
} finally {
  rmSync(temp, { recursive: true, force: true })
}
