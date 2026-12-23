// Runs the tests a pull request can affect: `node scripts/pull-request-tests.mjs <base>`.
// The core owns most of the suite, and nothing in it depends on its guides or on the
// packages and apps built on it, except the tests in `readsOthers`. So the core's tests
// are skipped when every changed file is `outsideCore`, and the whole suite runs for
// anything else, or when the base is unknown. Vitest's own `--changed` cannot decide
// this: the packages import each other through `dist`, which Git does not track.
import { spawnSync } from "node:child_process"

const outsideCore = [
  /^packages\/(?:adeptus-ui|adeptus-devtools|create-adeptus)\//,
  /^(?:examples|website|specs|tear|\.github|scripts\/review)\//,
  /^(?:packages\/adeptus\/)?[A-Z_]+\.md$/,
  /^packages\/adeptus\/skills\//,
]
/** What installs or configures the suite, wherever it is. */
const shared = /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|vite\.config\.ts)$/
/** The core's tests that read the other packages' files. */
const readsOthers = ["packages/adeptus/test/boundaries", "packages/adeptus/test/vite"]

const [base] = process.argv.slice(2)
const diff = base
  ? spawnSync("git", ["diff", "--name-only", "--no-renames", base, "HEAD"], { encoding: "utf8" })
  : undefined
const changed = diff?.status === 0 ? diff.stdout.split("\n").filter(Boolean) : []
const decisive = changed.find((file) => shared.test(file) || !outsideCore.some((path) => path.test(file)))
const skipCore = changed.length > 0 && decisive === undefined
console.log(
  skipCore
    ? `The core is untouched by ${changed.length} changed files: skipping the tests only it can break.`
    : `Running the whole suite: ${decisive ? `${decisive} changed` : "the changed files are unknown"}.`,
)

const paths = skipCore
  ? ["packages/adeptus-ui/", "packages/adeptus-devtools/", "packages/create-adeptus/", "examples/", ...readsOthers]
  : []
const { status } = spawnSync(process.execPath, ["node_modules/vite-plus/bin/vp", "test", "run", ...paths], {
  stdio: "inherit",
})
process.exit(status ?? 1)
