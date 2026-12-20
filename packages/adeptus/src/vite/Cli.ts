#!/usr/bin/env node
import { linkSkills } from "./Skills"
import { syncActions } from "./Sync"

const [, , command, flag, ...rest] = process.argv
const usage = "Usage: adeptus sync [--check]\n       adeptus init [--optional]"
const init = command === "init" && (flag === undefined || flag === "--optional")
const sync = command === "sync" && (flag === undefined || flag === "--check")
if (command === "--help" || command === "-h") {
  console.log(usage)
} else if (rest.length || (!init && !sync)) {
  console.error(usage)
  process.exitCode = 1
} else {
  try {
    if (init) {
      const messages = linkSkills(process.cwd())
      console.log(messages.join("\n") || "Adeptus skills already linked.")
    } else syncActions(process.cwd(), flag === "--check", console.warn)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (init && flag === "--optional") {
      console.warn(
        "Skipped automatic Adeptus skill setup: " +
          reason +
          "\nRun npx adeptus init from the project root after resolving the error.",
      )
    } else {
      console.error(reason)
      process.exitCode = 1
    }
  }
}
