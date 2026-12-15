// Follow up a difference between the full matrix and a direct visit.
// Reuse the original held-response, mount, and same-document click assertions.
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { webkit } from "playwright"
import { contracts } from "./journeys.mjs"
import { fixture, nextSite } from "./servers.mjs"

const id = "hydration-before-resource"
const output = resolve(process.env.QA_OUTPUT ?? "docs/qa/next-webkit-hidratacion.json")
const started = new Date().toISOString()
const lock = JSON.parse(await readFile("examples/next-market/package-lock.json", "utf8"))
const evidence = {
  started,
  node: process.version,
  next: lock.packages["node_modules/next"].version,
  engine: "webkit",
  version: null,
  contract: id,
  comparisonRuns: [],
  runs: [],
  observerControl: [],
}
// Optionally retain the corresponding row from earlier full-matrix invocations,
// including incomplete runs. Never replace the original benchmark artifact.
for (const file of process.argv.slice(2)) {
  const run = JSON.parse(await readFile(file, "utf8"))
  evidence.comparisonRuns.push({
    started: run.started,
    finished: run.finished,
    complete: run.complete,
    version: run.engines.webkit,
    next: run.packages.next,
    result: run.contracts["webkit/next"].find((row) => row.id === id),
  })
}
const upstream = await fixture()
let site, browser
try {
  site = await nextSite(upstream.origin)
  browser = await webkit.launch()
  evidence.version = browser.version()
  for (const sequence of ["focused", "full", "focused", "full", "focused"]) {
    const rows = await contracts(browser, site.origin, upstream, { only: sequence === "focused" ? id : undefined })
    const result = rows.find((row) => row.id === id)
    evidence.runs.push({ sequence, contractsRun: rows.length, result })
    console.log(sequence, result)
  }
  // Only vary the DOM timing observer (which reads layout during parsing).
  // The pending upstream, mount check, and same-document link are identical.
  await browser.close()
  browser = await webkit.launch()
  for (const observeHydration of [false, true, false, true, false, true]) {
    const [result] = await contracts(browser, site.origin, upstream, { only: id, observeHydration })
    evidence.observerControl.push({ at: new Date().toISOString(), observeHydration, result })
    console.log("observer", observeHydration, result.status)
  }
} finally {
  await browser?.close()
  await site?.close()
  await upstream.close()
}
evidence.finished = new Date().toISOString()
await mkdir(dirname(output), { recursive: true })
await writeFile(output, JSON.stringify(evidence, null, 2) + "\n")
