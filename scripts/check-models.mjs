// Check every TLA+ model in specs/: each configuration of the code as it is passes,
// and each configuration of the code before a fix still finds its counterexample.
// The checker is TLC from the jar named by TLA2TOOLS (`java` on PATH), or else the
// TLC-compatible `everystate` on PATH. Both exit 0 on a pass, 12 on a broken
// invariant and 13 on a broken property.
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempDisposableSync, readdirSync, renameSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

// PlusCal writes its translation into the input file. Give each run a
// private directory so concurrent checks leave sources and controls intact.
using workspace = mkdtempDisposableSync(join(tmpdir(), "adeptus-models-"))
const specs = workspace.path
cpSync(resolve(import.meta.dirname, "../specs"), specs, { recursive: true })
const files = readdirSync(specs, { recursive: true }).map((name) => name.replaceAll("\\", "/"))
for (const source of files.filter((name) => name.endsWith(".pcal"))) {
  const base = source.slice(0, -".pcal".length)
  const target = base + ".tla"
  if (existsSync(join(specs, target))) throw new Error(`Duplicate sources for ${target}`)
  if (!files.includes(base + ".cfg")) throw new Error(`Missing target configuration for ${source}`)
  renameSync(join(specs, source), join(specs, target))
  execFileSync("everystate", ["pcal", "-nocfg", target], { cwd: specs, stdio: "inherit" })
}

// What each configuration is expected to find. A configuration missing here fails
// the check, so a new one is never skipped in silence.
const expected = {
  "coherence/CheckedUpdate.cfg": "pass",
  "coherence/CheckedUpdate_evict.cfg": "violation",
  "coherence/CheckedUpdate_swallow.cfg": "violation",
  "coherence/CheckedUpdate_validate.cfg": "violation",
  "coherence/FamilyRetention.cfg": "pass",
  "coherence/FamilyRetention_cold.cfg": "violation",
  "coherence/FamilyRetention_collect.cfg": "violation",
  "coherence/FamilyRetention_commit.cfg": "violation",
  "coherence/FamilyRetention_stale.cfg": "violation",
  "coherence/FamilyRevision.cfg": "pass",
  "coherence/FamilyRevision_alias.cfg": "violation",
  "coherence/FamilyRevision_local.cfg": "violation",
  "coherence/FamilyRevision_cycle.cfg": "violation",
  "coherence/ProjectionExpiry.cfg": "pass",
  "coherence/ProjectionExpiry_branch.cfg": "violation",
  "coherence/ProjectionExpiry_edges.cfg": "violation",
  "coherence/ProjectionExpiry_inputs.cfg": "violation",
  "coherence/ProjectionExpiry_plan.cfg": "violation",
  "coherence/ReservationBoundary.cfg": "pass",
  "coherence/ReservationBoundary_missing.cfg": "violation",
  "coherence/ReservationBoundary_shallow.cfg": "violation",
  "coherence/ReservationBoundary_masked.cfg": "violation",
  "coherence/ReservationEvidence.cfg": "pass",
  "coherence/ReservationEvidence_collection.cfg": "violation",
  "coherence/ReservationEvidence_encoding.cfg": "violation",
  "coherence/ReservationEvidence_delivery.cfg": "violation",
  "coherence/ReservationGraph.cfg": "pass",
  "coherence/ReservationGraph_pending.cfg": "violation",
  "coherence/ReservationGraph_published.cfg": "violation",
  "coherence/ReservationGraph_transitive.cfg": "violation",
  "coherence/ReservationGraph_siblings.cfg": "violation",
  "coherence/ReservationLifetime.cfg": "pass",
  "coherence/ReservationLifetime_gc.cfg": "violation",
  "coherence/ReservationLifetime_lost.cfg": "violation",
  "coherence/SharedStorage_late.cfg": "violation",
  "coherence/StorageAddress.cfg": "pass",
  "coherence/StorageAddress_text.cfg": "violation",
  "coherence/VersionCompatibility.cfg": "pass",
  "coherence/VersionCompatibility_reset.cfg": "violation",
  "coherence/VersionCompatibility_unrelated.cfg": "violation",

  "ActionRuns.cfg": "pass",
  "ActionRuns_before.cfg": "violation",
  "ActionRuns_before_redirect.cfg": "violation",
  "CommitLock.cfg": "pass",
  "CommitLock_before_inherit.cfg": "violation",
  "DataCache.cfg": "pass",
  "DataCache_before.cfg": "violation",
  "DataCache_before_expire.cfg": "violation",
  "DataCache_before_goesback.cfg": "violation",
  "LocalPublication.cfg": "pass",
  "LocalPublication_before_split.cfg": "violation",
  "LocalPublication_before_upgrade.cfg": "violation",
  "Navigations.cfg": "pass",
  "Navigations_before.cfg": "violation",
  "Navigations_before_claim.cfg": "violation",
  "Navigations_before_precommit.cfg": "violation",
  // Links and router.navigate alone did not break the promises before the fixes.
  "Navigations_before_pushes.cfg": "pass",
  "Navigations_history_redirects.cfg": "pass",
  "Publication.cfg": "pass",
  "Publication_before.cfg": "violation",
  "SharedStorage.cfg": "pass",
  "SharedStorage_before_cas.cfg": "violation",
  "SharedStorage_before_split.cfg": "violation",
  "SharedStorage_before_install.cfg": "violation",
}

const outcome = (status) => (status === 0 ? "pass" : status === 12 || status === 13 ? "violation" : "error")

const jar = process.env.TLA2TOOLS
const checker =
  jar === undefined
    ? (config, module) => ["everystate", ["-config", config, "-workers", "auto", module]]
    : (config, module, metadir) => [
        "java",
        [
          "-XX:+UseParallelGC",
          "-cp",
          resolve(jar),
          "tlc2.TLC",
          "-config",
          config,
          "-workers",
          "auto",
          "-metadir",
          metadir,
          "-cleanup",
          // A broken promise is printed; no trace module is left beside the models.
          "-noGenerateSpecTE",
          module,
        ],
      ]

const configs = files.filter((name) => name.endsWith(".cfg")).sort()
const failures = []
for (const name of Object.keys(expected)) if (!configs.includes(name)) failures.push(`${name}: missing configuration`)
for (const name of configs.filter((name) => !(name in expected))) failures.push(`${name}: no expected outcome`)

for (const config of configs.filter((name) => name in expected)) {
  const module =
    config === "coherence/SharedStorage_late.cfg" ? "SharedStorage.tla" : config.replace(/(_.*)?\.cfg$/, ".tla")
  using metadir = mkdtempDisposableSync(join(tmpdir(), "adeptus-tlc-"))
  const [command, args] = checker(config, module, metadir.path)
  const started = performance.now()
  const run = spawnSync(command, args, { cwd: specs, encoding: "utf8" })
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  if (run.error !== undefined) throw run.error
  const found = outcome(run.status)
  console.log(`${config}: ${found} (exit ${run.status}, ${seconds}s)`)
  if (found !== expected[config]) {
    failures.push(`${config}: expected ${expected[config]}, got ${found} (exit ${run.status})`)
    console.log(run.stdout, run.stderr)
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"))
  process.exitCode = 1
}
