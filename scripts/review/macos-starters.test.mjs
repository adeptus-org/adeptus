import assert from "node:assert/strict"
import { test } from "node:test"
import { macosResult } from "./macos-starters.mjs"

const job = {
  name: "Starters on Node 24 (macos-latest)",
  labels: ["macos-latest"],
  status: "completed",
  conclusion: "cancelled",
  runner_id: 0,
  runner_name: "",
  steps: [],
}
const allocation = {
  annotation_level: "failure",
  message: "The job was not acquired by Runner of type hosted even after multiple attempts",
}
const capacity = {
  annotation_level: "notice",
  message: "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
}

await test("only GitHub's unassigned macOS capacity cancellation is excused", () => {
  assert.equal(macosResult([job], [allocation, capacity]), "unavailable")
  for (const annotations of [
    [],
    [capacity],
    [allocation],
    [allocation, capacity, { ...allocation, message: "Cancelled" }],
  ]) {
    assert.throws(() => macosResult([job], annotations))
  }
  for (const change of [
    { runner_id: 42 },
    { runner_name: "Mac" },
    { steps: [{ conclusion: "failure" }] },
    { conclusion: "failure" },
    { conclusion: "timed_out" },
    { labels: ["ubuntu-latest"] },
  ]) {
    assert.throws(() => macosResult([{ ...job, ...change }], [allocation, capacity]))
  }
  assert.throws(() => macosResult([], []))
  assert.throws(() => macosResult([job, job], [allocation, capacity]))
})

await test("a release needs a successful starter step even if GitHub reports the job as successful", () => {
  const step = { name: "Run npm run qa:starters", conclusion: "success" }
  const run = { ...job, name: "verify / " + job.name, runner_id: 42, conclusion: "success", steps: [step] }
  assert.equal(macosResult([run], []), "passed")
  for (const conclusion of ["failure", "cancelled", "skipped", "timed_out"]) {
    assert.throws(() => macosResult([{ ...run, steps: [{ ...step, conclusion }] }], []))
  }
  assert.throws(() => macosResult([{ ...run, steps: [step, { conclusion: "failure" }] }], []))
})
