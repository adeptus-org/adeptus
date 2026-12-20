import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build } from "vite/rolldown"
import { expect, it } from "vite-plus/test"
import { preserveNamespaces } from "../../../../scripts/pack-namespaces"

it("keeps new and nested namespaces tree-shakeable across a renamed package entry", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "adeptus-namespaces-")))
  try {
    await mkdir(join(root, "src/browser"), { recursive: true })
    await writeFile(
      join(root, "src/browser/index.ts"),
      `
      export type * as Types from "./types"
      export * as Tools from "../tools"
      export * as Other from "../other"
    `,
    )
    await writeFile(join(root, "src/browser/types.ts"), "export type Label = string")
    await writeFile(join(root, "src/tools.ts"), 'export * as Text from "./text"')
    await writeFile(join(root, "src/text.ts"), 'export const title = "visible", unused = "unrelated"')
    await writeFile(join(root, "src/other.ts"), 'export const message = "another namespace"')

    const input = { web: "src/browser/index.ts", separate: "src/other.ts" }
    const plugins = [preserveNamespaces(root, input)]
    const output = { dir: join(root, "dist"), preserveModules: true, preserveModulesRoot: join(root, "src") }
    // A new run with the same config must emit every namespace again.
    await build({ cwd: root, input, plugins, output, write: false })
    await build({ cwd: root, input, plugins, output })

    await writeFile(
      join(root, "app.js"),
      `
      import { Tools, Other } from "./dist/web.js"
      console.log(Tools.Text.title, Other.message)
    `,
    )
    const app = await build({ cwd: root, input: "app.js", write: false })
    expect(app.output).toHaveLength(1)
    expect(app.output[0].code).toContain("visible")
    expect(app.output[0].code).toContain("another namespace")
    expect(app.output[0].code).not.toContain("unrelated")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
