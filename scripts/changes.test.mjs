import assert from "node:assert/strict"
import { test } from "node:test"
import { bumpManifest, bumpText, nextVersion, parseChange, releaseChangelog, shipsInPackage } from "./changes.mjs"

test("a change file gives its bump, section and entry", () => {
  const change = parseChange("prefetch.md", "---\nbump: minor\nsection: Added\n---\n\n`router.preload` warms a page.\n")
  assert.deepEqual(change, {
    name: "prefetch.md",
    bump: "minor",
    section: "Added",
    body: "`router.preload` warms a page.",
  })
})

test("a change file without front matter, a known bump or an entry is refused", () => {
  assert.throws(() => parseChange("a.md", "Fixed a bug"), /a\.md: start with front matter/)
  assert.throws(() => parseChange("b.md", "---\nbump: huge\nsection: Fixed\n---\nText"), /b\.md: bump is one of/)
  assert.throws(() => parseChange("c.md", "---\nbump: patch\nsection: Misc\n---\nText"), /c\.md: section is one of/)
  assert.throws(() => parseChange("d.md", "---\nbump: patch\nsection: Fixed\n---\n\n"), /d\.md: write the changelog/)
})

test("the largest bump decides the next version", () => {
  assert.equal(nextVersion("0.2.0", ["patch"]), "0.2.1")
  assert.equal(nextVersion("0.2.3", ["patch", "minor"]), "0.3.0")
  assert.equal(nextVersion("0.2.3", ["minor", "major"]), "1.0.0")
  assert.throws(() => nextVersion("0.2.0", []), /No changes/)
  assert.throws(() => nextVersion("0.3.0-beta.1", ["patch"]), /not a stable version/)
})

const changelog = `# Changelog

## [Unreleased]

### Fixed

- Written by hand before change files.

## [0.2.0] - 2026-12-15

### Added

- Old entry.

[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/adeptus-org/adeptus/compare/v0.1.3...v0.2.0
`

test("the release moves Unreleased and the change files under the new version, by section", () => {
  const changes = [
    { name: "a.md", bump: "patch", section: "Fixed", body: "A fixed bug." },
    { name: "b.md", bump: "minor", section: "Added", body: "A new API\nover two lines." },
  ]
  const { changelog: updated, section } = releaseChangelog(changelog, "0.2.0", "0.3.0", "2027-01-05", changes)
  assert.equal(
    section,
    `## [0.3.0] - 2027-01-05

### Added

- A new API
  over two lines.

### Fixed

- Written by hand before change files.
- A fixed bug.
`,
  )
  assert.equal(
    updated,
    `# Changelog

## [Unreleased]

${section}
## [0.2.0] - 2026-12-15

### Added

- Old entry.

[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/adeptus-org/adeptus/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/adeptus-org/adeptus/compare/v0.1.3...v0.2.0
`,
  )
})

test("manifests move the lockstep version and the framework ranges, nothing else", () => {
  const manifest = {
    name: "@adeptus/devtools",
    version: "0.2.0",
    dependencies: { effect: "0.2.0" },
    peerDependencies: { "@adeptus/core": "0.2.0", "@adeptus/ui": "^0.2.0" },
  }
  assert.deepEqual(bumpManifest(manifest, "0.2.0", "0.2.1"), {
    name: "@adeptus/devtools",
    version: "0.2.1",
    dependencies: { effect: "0.2.0" },
    peerDependencies: { "@adeptus/core": "0.2.1", "@adeptus/ui": "^0.2.0" },
  })
  assert.equal(manifest.version, "0.2.0")
})

test("text moves install commands, archive names and the version badge", () => {
  const text = 'npm i -D @adeptus/devtools@0.2.0 ./adeptus-core-0.2.0.tgz "v0.2.0" @since 0.2.0 0.2.0'
  assert.equal(
    bumpText(text, "0.2.0", "0.3.0"),
    'npm i -D @adeptus/devtools@0.3.0 ./adeptus-core-0.3.0.tgz "v0.3.0" @since 0.2.0 0.2.0',
  )
})

test("a package's sources ship and its tests do not", () => {
  assert.ok(shipsInPackage("packages/adeptus/src/core/Router.ts"))
  assert.ok(shipsInPackage("packages/create-adeptus/templates/src/app.ts"))
  assert.ok(!shipsInPackage("packages/adeptus/test/navigation/back.test.ts"))
  assert.ok(!shipsInPackage("examples/market/src/app.ts"))
})
