import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"

// A reusable workflow prefixes the same matrix job with its caller's name.
const macos = (job) => /^(verify \/ )?Starters on Node 24 \(macos-latest\)$/.test(job.name)

export function macosResult(jobs, annotations) {
  const matches = jobs.filter(macos)
  assert.equal(matches.length, 1, "Expected one macOS starter job")
  const [job] = matches
  assert.deepEqual(job.labels, ["macos-latest"])
  assert.equal(job.status, "completed")
  if (job.conclusion === "success") {
    assert.ok(job.steps.some((step) => step.name === "Run npm run qa:starters" && step.conclusion === "success"))
    assert.ok(job.steps.every((step) => step.conclusion === "success" || step.conclusion === "skipped"))
    return "passed"
  }

  assert.equal(job.conclusion, "cancelled")
  assert.equal(job.runner_id, 0)
  assert.equal(job.runner_name, "")
  assert.deepEqual(job.steps, [])
  assert.deepEqual(
    annotations.filter((item) => item.annotation_level === "failure").map((item) => item.message),
    ["The job was not acquired by Runner of type hosted even after multiple attempts"],
  )
  assert.ok(
    annotations.some(
      (item) =>
        item.annotation_level === "notice" &&
        item.message ===
          "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
    ),
  )
  return "unavailable"
}

if (import.meta.main) {
  const api = (path) =>
    JSON.parse(execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/${path}`], { encoding: "utf8" }))
  const { jobs } = api(`actions/runs/${process.env.GITHUB_RUN_ID}/jobs?filter=latest&per_page=100`)
  const job = jobs.find(macos)
  const annotations = job?.conclusion === "cancelled" ? api(`check-runs/${job.id}/annotations`) : []
  if (macosResult(jobs, annotations) === "unavailable") {
    console.log(
      `::warning::GitHub could not allocate a macOS runner. Starter tests did not run on macOS: ${job.html_url}`,
    )
  }
}
