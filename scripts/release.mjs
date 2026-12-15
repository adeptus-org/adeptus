// Run without flags to audit the same bytes that npm will receive.
// The publishing job only needs Node, npm and the verified release artifacts.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"

const directory = resolve("dist/release")
const root = JSON.parse(readFileSync("package.json", "utf8"))
const registry = "https://registry.npmjs.org"
const publish = process.argv.includes("--publish")
const names = ["@adeptus/core", "@adeptus/ui", "@adeptus/devtools", "create-adeptus"]
const files = readdirSync(directory).filter((file) => file.endsWith(".tgz"))
const version = root.version
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.equal(files.length, names.length)
assert.ok(root.private)
if (publish) {
  assert.equal(process.env.GITHUB_ACTIONS, "true")
  assert.equal(process.env.GITHUB_REPOSITORY, "adeptus-org/adeptus")
  assert.equal(process.env.GITHUB_REF, "refs/tags/v" + version)
}

const tar = (file, ...args) =>
  execFileSync("tar", [...args.slice(0, 1), file, ...args.slice(1)], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  })
const archives = names.map((name) => {
  const filename = name.replace(/^@/, "").replace("/", "-") + "-" + version + ".tgz"
  assert.ok(files.includes(filename), "Missing " + filename)
  const file = join(directory, filename)
  const manifest = JSON.parse(tar(file, "-xOf", "package/package.json"))
  const paths = tar(file, "-tzf").trim().split("\n")
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert.ok(!manifest.private)
  assert.equal(manifest.publishConfig.access, "public")
  assert.equal(manifest.repository.url, root.repository.url)
  assert.equal(manifest.license, root.license)
  assert.ok(root.license && paths.includes("package/LICENSE"), "Missing license in " + name)
  assert.ok(paths.includes("package/README.md"))
  for (const path of paths) {
    assert.match(
      path,
      /^package\/(?:README\.md|LICENSE|AGENTS\.md|package\.json|dist\/.+|templates\/.+|skills\/[\w-]+\/[\w./-]+\.md|layer\.css|index\.mjs|adeptus\.mjs)$/,
    )
    assert.doesNotMatch(
      path,
      /(?:^|\/)(?:\.{1,2}|\.env[^/]*|node_modules|\.npmrc)(?:\/|$)|\.(?:pem|key|p12|sqlite|tgz)$/i,
    )
  }
  for (const entry of Object.values(manifest.exports ?? {})) {
    for (const target of typeof entry === "string" ? [entry] : Object.values(entry)) {
      assert.ok(paths.includes("package/" + target.replace(/^\.\//, "")), name + " is missing " + target)
    }
  }
  for (const [peer, range] of Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies })) {
    assert.doesNotMatch(range, /^(?:file|link|workspace):/)
    if (names.includes(peer)) assert.equal(range, version)
  }
  if (name === "@adeptus/core") {
    assert.equal(manifest.bin.adeptus, "adeptus.mjs")
    assert.ok(paths.includes("package/adeptus.mjs") && paths.includes("package/dist/adeptus.js"))
    assert.ok(paths.includes("package/skills/adeptus-core/SKILL.md"), "Missing agent skills in " + name)
  }
  if (name === "@adeptus/ui")
    assert.ok(paths.includes("package/skills/adeptus-ui/SKILL.md"), "Missing agent skills in " + name)
  if (name === "create-adeptus") {
    assert.equal(manifest.bin["create-adeptus"].replace(/^\.\//, ""), "index.mjs")
    assert.ok(paths.includes("package/templates/src/app.ts"))
  }
  const integrity = "sha512-" + createHash("sha512").update(readFileSync(file)).digest("base64")
  console.log(name, version, paths.length, "files", integrity)
  return { file, name, integrity }
})

// A branch can change package contents without bumping the released version.
// During a release, always check the registry before publishing anything.
if (!publish && process.argv.includes("--archives-only")) process.exit(0)

// A retry may encounter a version already published by this release. Verify
// its bytes before skipping it. A mismatching version stops the whole job.
const pending = []
for (const archive of archives) {
  const url = registry + "/" + archive.name.replace("/", "%2f") + "/" + version
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (response.status === 404) pending.push(archive)
  else {
    assert.equal(response.status, 200, "Cannot inspect " + archive.name)
    assert.equal(
      (await response.json()).dist.integrity,
      archive.integrity,
      "Different archive already on npm for " + archive.name,
    )
    console.log("Already published", archive.name)
  }
}
for (const { file } of pending) {
  execFileSync(
    "npm",
    [
      "publish",
      file,
      "--registry",
      registry,
      "--access",
      "public",
      "--ignore-scripts",
      ...(publish ? ["--provenance"] : ["--dry-run"]),
    ],
    { stdio: "inherit" },
  )
}

// Prerelease placeholders left on npm should point users to a real release.
// Deprecating needs a maintainer's npm login, so this only prints the command.
for (const name of names) {
  const response = await fetch(registry + "/" + name.replace("/", "%2f"), { signal: AbortSignal.timeout(20_000) })
  if (response.status !== 200) continue
  const { versions } = await response.json()
  for (const [published, { deprecated }] of Object.entries(versions)) {
    if (!published.startsWith("0.0.0-") || deprecated) continue
    console.warn(`Placeholder ${name}@${published} is not deprecated. A maintainer should run:
  npm deprecate ${name}@${published} "Placeholder release. Install the latest version."`)
  }
}
