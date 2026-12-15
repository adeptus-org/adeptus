import { mkdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import { dirname, resolve } from "node:path"
import { engines } from "../../examples/market/scripts/engines.mjs"
import { contracts, sample } from "./journeys.mjs"
import { comparison } from "./targets.mjs"
import { fixture, latency } from "./servers.mjs"

const target = comparison(process.argv[2])
const pairs = Number(process.env.QA_PAIRS ?? 15)
if (!Number.isInteger(pairs) || pairs < 1) throw new Error("QA_PAIRS must be a positive integer")
const output = resolve(process.env.QA_OUTPUT ?? target.report("benchmark"))
const lock = JSON.parse(await readFile("package-lock.json", "utf8")).packages
const targetLock = JSON.parse(await readFile(`examples/${target.name}-market/package-lock.json`, "utf8")).packages
const results = {
  complete: false,
  packages: {
    effect: lock["node_modules/effect"].version,
    vite: lock["node_modules/vite"].version,
    ...Object.fromEntries(target.packages.map((pkg) => [pkg, targetLock[`node_modules/${pkg}`].version])),
  },
  started: new Date().toISOString(),
  node: process.version,
  os: os.platform() + " " + os.release(),
  cpu: os.cpus()[0].model,
  latencyMs: latency,
  pairs,
  engines: {},
  contracts: {},
  samples: [],
  summary: {},
}
const clean = []
try {
  const upstream = await fixture()
  clean.push(upstream.close)
  const sites = {}
  for (const [name, create] of target.sites) {
    const site = await create(upstream.origin)
    clean.push(site.close)
    sites[name] = site.origin
  }
  for (const engine of engines) {
    const browser = await engine.launch()
    try {
      results.engines[engine.name()] = browser.version()
      for (const [name, site] of Object.entries(sites)) {
        const rows = await contracts(browser, site, upstream)
        results.contracts[engine.name() + "/" + name] = rows
        for (const row of rows) console.log(engine.name(), name, row.id, row.status, row.error ?? "")
        if (rows.some((row) => row.status === "fail")) process.exitCode = 1
      }
      if (engine.name() !== "chromium") continue
      // First complete pair warms both servers. Fresh contexts and alternating order
      // for each following pair control browser caching and gradual system drift.
      for (let i = 0; i <= pairs; i++) {
        const order = i % 2 === 0 ? [target.name, "effect"] : ["effect", target.name]
        for (const name of order) {
          const values = await sample(browser, sites[name], upstream)
          if (i > 0) results.samples.push({ pair: i, name, ...values })
        }
        console.log("pair", i, "/", pairs)
      }
    } finally {
      await browser.close()
    }
  }
  const summarize = (values) => {
    values.sort((a, b) => a - b)
    const mid = Math.floor(values.length / 2)
    const median = values.length % 2 ? values[mid] : (values[mid] + values[mid - 1]) / 2
    return { median, p90: values[Math.ceil(values.length * 0.9) - 1] }
  }
  for (const key of Object.keys(results.samples[0]).filter((key) => key.endsWith("Ms"))) {
    const values = (name) => results.samples.filter((s) => s.name === name).map((s) => s[key])
    const effect = values("effect"),
      compared = values(target.name)
    results.summary[key] = {
      effect: summarize([...effect]),
      [target.name]: summarize([...compared]),
      [`paired${target.label}MinusEffect`]: summarize(compared.map((v, i) => v - effect[i])),
    }
  }
  results.complete = true
  console.table(
    Object.fromEntries(
      Object.entries(results.summary).map(([k, v]) => [
        k,
        { Effect: v.effect.median.toFixed(1), [target.label]: v[target.name].median.toFixed(1) },
      ]),
    ),
  )
} finally {
  for (const close of clean.reverse()) await close()
  results.finished = new Date().toISOString()
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(results, null, 2) + "\n")
  console.log(output)
}
