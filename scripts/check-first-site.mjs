// Rehearse the published instructions without workspace resolution or a starter.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { npmSync } from "./npm.mjs"
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath, pathToFileURL } from "node:url"
import { chromium } from "playwright"
const cwd = await mkdtemp(join(tmpdir(), "adeptus-first-site-"))
const read = (path) => readFile(join(cwd, "node_modules/@adeptus/core", path), "utf8")
const npm = (...args) => npmSync(args, { cwd, stdio: "inherit" })
try {
  const pkg = fileURLToPath(new URL("../packages/adeptus", import.meta.url))
  npmSync(["pack", "--ignore-scripts", "--silent", "--pack-destination", cwd], { cwd: pkg })
  const archives = (await readdir(cwd)).filter((name) => name.endsWith(".tgz"))
  assert.equal(archives.length, 1)
  const [archive] = archives
  npm("init", "-y")
  npm("pkg", "set", "type=module")
  npm("install", "--prefer-offline", "--no-audit", "--no-fund", "./" + archive, "effect@~4.2.0")
  npm("install", "--prefer-offline", "--no-audit", "--no-fund", "-D", "vite@^8", "typescript@7.0.2", "@types/node")
  const core = "skills/adeptus-core/"
  assert.ok(!(await readdir(cwd)).includes(".agents"))
  // Simulate a filesystem without symlinks, including when QA runs as root.
  const blocked = join(cwd, "block-links.mjs")
  await writeFile(
    blocked,
    `
    import fs from "node:fs"
    import {syncBuiltinESMExports} from "node:module"
    fs.symlinkSync = () => { throw new Error("links unavailable") }
    syncBuiltinESMExports()
  `,
  )
  const runBlocked = (...flags) =>
    spawnSync(
      process.execPath,
      ["--import", pathToFileURL(blocked).href, "node_modules/@adeptus/core/adeptus.mjs", "init", ...flags],
      { cwd, encoding: "utf8" },
    )
  const automatic = runBlocked("--optional")
  assert.equal(automatic.status, 0, automatic.stderr)
  assert.match(automatic.stderr, /links unavailable[\s\S]*npx adeptus init/)
  const explicit = runBlocked()
  assert.equal(explicit.status, 1)
  assert.match(explicit.stderr, /links unavailable/)
  npm("exec", "--offline", "--", "adeptus", "init")
  npm("exec", "--offline", "--", "adeptus", "init")
  for (const agent of [".agents", ".claude"]) {
    const linked = join(cwd, agent, "skills", "adeptus-core", "SKILL.md")
    assert.equal(await readFile(linked, "utf8"), await read(core + "SKILL.md"))
  }
  const nested = join(cwd, "apps", "nested")
  await mkdir(nested, { recursive: true })
  await writeFile(join(nested, "package.json"), "{}")
  const hoisted = spawnSync(process.execPath, [join(cwd, "node_modules/@adeptus/core/adeptus.mjs"), "init"], {
    cwd: nested,
    encoding: "utf8",
  })
  assert.equal(hoisted.status, 0, hoisted.stderr)
  const resolver = "require.resolve('@adeptus/core/package.json')"
  const resolved = spawnSync(process.execPath, ["-p", resolver], { cwd: nested, encoding: "utf8" })
  assert.equal(resolved.status, 0, resolved.stderr)
  assert.equal(await readFile(join(resolved.stdout.trim(), "..", "AGENTS.md"), "utf8"), await read("AGENTS.md"))
  for (const skill of await readdir(join(nested, ".agents", "skills"), { withFileTypes: true })) {
    if (!skill.isSymbolicLink()) continue
    const instructions = await readFile(join(nested, ".agents", "skills", skill.name, "SKILL.md"), "utf8")
    assert.ok(instructions.includes(resolver), skill.name)
  }
  assert.ok((await read("AGENTS.md")).includes(core + "SKILL.md"))
  assert.ok((await read(core + "SKILL.md")).includes("references/first-site.md"))
  const guide = await read(core + "references/first-site.md")
  const scripts = guide.match(/^npm pkg set (scripts\.dev=.*)$/m)?.[1]
  assert.ok(scripts)
  npm("pkg", "set", ...Array.from(scripts.matchAll(/scripts\.\w+=(?:"[^"]+"|\S+)/g), (m) => m[0].replaceAll('"', "")))
  await mkdir(join(cwd, "src"))
  for (const file of ["vite.config.ts", "src/app.ts", "tsconfig.json"]) {
    const body = guide.split(file === "tsconfig.json" ? "```json\n" : "```ts\n// " + file + "\n")[1]?.split("\n```")[0]
    assert.ok(body, file)
    await writeFile(join(cwd, file), body)
  }
  npm("run", "typecheck")
  npm("run", "build")
  await writeFile(
    join(cwd, "preview.mjs"),
    'import { preview } from "vite"; export const server = await preview({preview:{host:"127.0.0.1",port:0}})',
  )
  const previous = process.cwd()
  process.chdir(cwd)
  try {
    const { server } = await import(pathToFileURL(join(cwd, "preview.mjs")).href)
    try {
      const browser = await chromium.launch()
      try {
        for (const javaScriptEnabled of [false, true]) {
          const page = await browser.newPage({ javaScriptEnabled })
          page.setDefaultTimeout(5000)
          const errors = []
          page.on("pageerror", (e) => errors.push(e.message))
          const base = server.resolvedUrls.local[0]
          await page.goto(base)
          await page.getByText("Plan a visit").click()
          await page.waitForURL(new URL("/visit", base).href)
          await page.reload()
          await page.goBack()
          await page.waitForURL(base)
          await page.getByText("Plan a visit").click()
          await page.waitForURL(new URL("/visit", base).href)
          assert.equal(await page.textContent("h1"), "Visit the studio")
          await page.getByText("Back to studio").click()
          await page.waitForURL(base)
          assert.equal(await page.textContent("h1"), "Open studio")
          assert.deepEqual(errors, [])
        }
      } finally {
        await browser.close()
      }
    } finally {
      await server.close()
    }
  } finally {
    process.chdir(previous)
  }
  console.log("Installed guide passed in a fresh npm project with and without JavaScript.")
} finally {
  await rm(cwd, { recursive: true, force: true })
}
