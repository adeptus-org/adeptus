// The core (`effect-router`, `/web`, `/server`, and every other entry) never imports
// the retaining cache (`effect-router/cache`): a router that keeps nothing ships none
// of it. Checked on the sources: every relative import outside `src/cache` resolves
// outside it.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src")
const cache = join(src, "cache")

const filesIn = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts")).map((name) => join(dir, name))

it("no module outside effect-router/cache imports it", () => {
  const offending = filesIn(src)
    .filter((file) => !file.startsWith(cache + "/"))
    .flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/from "(\.[^"]+)"/g)]
        .map(([, specifier]) => resolve(dirname(file), specifier!))
        .filter((target) => target === cache || target.startsWith(cache + "/"))
        .map((target) => `${relative(src, file)} -> ${relative(src, target)}`)
    )
  expect(offending).toEqual([])
})
