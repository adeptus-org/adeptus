import { Replay } from "@adeptus/core"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

const dir = await mkdtemp("agent-recipes-")
try {
  const sources = new Set()
  for (const pkg of ["adeptus", "adeptus-ui", "adeptus-devtools"]) {
    const guide = await readFile(`packages/${pkg}/AGENTS.md`, "utf8")
    const recipes = [...guide.matchAll(/^```ts\n([\s\S]*?)\n```$/gm)]
    if (recipes.length !== 5) throw new Error(`Expected five recipes in ${pkg}`)
    for (const [, source] of recipes) {
      const lines = source.split("\n").length
      if (lines < 15 || lines > 25) throw new Error(`${pkg} recipe has ${lines} lines`)
      sources.add(source)
    }
  }
  await writeFile(
    join(dir, "routes.ts"),
    `
    import { Route } from "@adeptus/core"
    export const tree = Route.tree([{ path: "/", route: Route.define({ id: "home" }) }])
  `,
  )
  sources.add(Replay.toVitest({ start: "/", events: [] }, { appImport: "./routes", appExport: "tree", routes: "tree" }))
  const files = []
  for (const source of sources) {
    const file = join(dir, `${files.length}.ts`)
    await writeFile(file, source)
    files.push(file)
  }
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--module",
      "preserve",
      "--target",
      "esnext",
      ...files,
    ],
    { stdio: "inherit" },
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
