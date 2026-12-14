#!/usr/bin/env node
import { syncActions } from "./Sync"

const [, , command, flag, ...rest] = process.argv
const usage = "Usage: adeptus sync [--check]"
if (command === "--help" || command === "-h") {
  console.log(usage)
} else if (command !== "sync" || (flag !== undefined && flag !== "--check") || rest.length) {
  console.error(usage)
  process.exitCode = 1
} else {
  try {
    syncActions(process.cwd(), flag === "--check")
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
