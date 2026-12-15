// npm, run through its own entry by this Node: the same command on every platform.
// On Windows `npm` is a batch file (npm.cmd), which Node starts only through a shell
// that would re-read every argument. The npm that runs a script names its entry in
// npm_execpath; a script run without npm uses the npm that ships with this Node.
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"

const bundled =
  process.platform === "win32"
    ? join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")
    : join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")
const invoked = process.env.npm_execpath
const cli = invoked !== undefined && /npm-cli\.[cm]?js$/.test(invoked) ? invoked : bundled
if (!existsSync(cli)) throw new Error("Cannot find npm's entry: run this script with `npm run`")

/** `npm ...args`, as execFileSync runs it. */
export const npmSync = (args, options) => execFileSync(process.execPath, [cli, ...args], options)

/** `npm ...args`, as spawnSync runs it: its status, not an exception. */
export const npmSpawn = (args, options) => spawnSync(process.execPath, [cli, ...args], options)
