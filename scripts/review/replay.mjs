import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

// Execute the exact MCP response as an application test, resolving the same
// packages as Weather. The fixture has no live Weather client or server.
export const checkReplay = async (root, source) => {
  const cwd = await mkdtemp("weather-replay-")
  try {
    for (const path of ["src", "tsconfig.json", "vite.config.ts", "package.json"]) {
      await cp(join(root, path), join(cwd, path), { recursive: true })
    }
    await mkdir(join(cwd, "test"))
    await writeFile(join(cwd, "test/export.test.ts"), source)
    const run = (command, args) => execFileSync(command, args, { cwd, encoding: "utf8", stdio: "pipe" })
    run("tsc", ["--noEmit"])
    run("vp", ["test", "run", "test/export.test.ts"])
    // A changed route must break the replay even though navigation still commits.
    const routes = join(cwd, "src/routes.ts")
    const original = await readFile(routes, "utf8")
    await writeFile(routes, original.replace('path: "city/:slug"', 'path: "town/:slug"'))
    assert.throws(
      () => run("vp", ["test", "run", "test/export.test.ts"]),
      (error) =>
        (error.stdout + error.stderr).includes("AssertionError") && (error.stdout + error.stderr).includes("NotFound"),
    )
    console.log("MCP Vitest export passed offline and detected a changed route")
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
