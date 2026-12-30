import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createServer, normalizePath, resolveConfig } from "vite"
import { afterEach, expect, it } from "vitest"
import { adeptus } from "../../src/vite"
import { syncActions } from "../../src/vite/Sync"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adeptus-sync-")))
  roots.push(root)
  const src = join(root, "src")
  mkdirSync(src)
  writeFileSync(join(src, "app.ts"), "export const app = { tree: {} }")
  return { root, src, index: join(src, ".adeptus/actions.server.ts"), entry: join(src, ".adeptus/entry.server.ts") }
}

it("emits sorted static imports without executing modules, catches stale files and cleans the last entry", () => {
  const { root, src, index, entry } = fixture()
  expect(syncActions(root)).toBe(false)
  // Only the browser entry's type check: no server module is generated for this app.
  expect(existsSync(join(src, ".adeptus/client.check.ts"))).toBe(true)
  expect(existsSync(entry)).toBe(false)
  const group = join(src, "write.actions.server.ts")
  mkdirSync(join(src, "nested"))
  const child = join(src, "nested", "action.actions.server.ts")
  const ignored = ["node_modules", ".hidden"]
  for (const name of ignored) {
    mkdirSync(join(src, name))
    writeFileSync(join(src, name, "ignored.actions.server.ts"), "")
  }
  writeFileSync(group, "throw new Error('must not execute')")
  writeFileSync(child, "")
  writeFileSync(join(src, "private.server.ts"), "")
  expect(() => syncActions(root, true)).toThrow(/stale/)
  expect(existsSync(entry)).toBe(false)
  expect(syncActions(root)).toBe(true)
  const saved = statSync(index)
  const generated = readFileSync(index, "utf8")
  expect(generated).toContain('import group0 from "../nested/action.actions.server"')
  expect(generated).toContain('import group1 from "../write.actions.server"')
  expect(generated).toContain("[...group0, ...group1]")
  expect(generated).not.toMatch(/ignored|private/)
  expect(syncActions(root, true)).toBe(true)
  expect(syncActions(root)).toBe(true)
  expect(statSync(index).ino).toEqual(saved.ino)
  unlinkSync(child)
  unlinkSync(group)
  expect(() => syncActions(root, true)).toThrow(/stale/)
  expect(syncActions(root)).toBe(false)
  expect(existsSync(index)).toBe(false)
  expect(existsSync(entry)).toBe(false)
})

// tsc, or a Vite server, run in real time: a loaded machine stretches them, hence the
// budgets of a minute.
it("typechecks generated imports with the starter's tsconfig and detects an unmet service", () => {
  const { root, src } = fixture()
  const modules = fileURLToPath(new URL("../../../../node_modules", import.meta.url))
  symlinkSync(modules, join(root, "node_modules"), "junction")
  writeFileSync(
    join(root, "tsconfig.json"),
    readFileSync(new URL("../../../create-adeptus/templates/tsconfig.json", import.meta.url)),
  )
  writeFileSync(
    join(src, "app.ts"),
    `
    import { FormAction } from "@adeptus/core"
    import { App, Page } from "@adeptus/core/web"
    import { Schema } from "effect"
    export const edit = Page.define({
      path: "/",
      actions: { save: FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.Never }) },
      view: (_, ui) => ui.el("div", {}),
    })
    export default App.define({ pages: [edit] })
  `,
  )
  writeFileSync(
    join(src, "save.actions.server.ts"),
    `
    import { ServerActions } from "@adeptus/core/server"
    import { Context } from "effect"
    import { edit } from "./app"
    export class Writer extends Context.Service<Writer, boolean>()("test/Writer") {}
    export default ServerActions.forPage(edit, { save: () => Writer })
  `,
  )
  const check = () =>
    spawnSync(process.execPath, [join(modules, "typescript/bin/tsc"), "--noEmit", "--pretty", "false"], {
      cwd: root,
      encoding: "utf8",
    })
  syncActions(root)
  const missing = check()
  expect(missing.status).not.toBe(0)
  // The first error names the service, not the options' whole type.
  expect(missing.stdout.split("\n")[0]).toMatch(/entry\.server\.ts.*These services have no Layer on the server.*Writer/)
  writeFileSync(
    join(src, "app.server.ts"),
    `
    import { Layer } from "effect"
    import { Writer } from "./save.actions.server"
    export const services = Layer.succeed(Writer, true)
  `,
  )
  syncActions(root)
  const valid = check()
  expect(valid.status, valid.stdout + valid.stderr).toBe(0)
  // The same service, built once for the application instead of for each request.
  writeFileSync(
    join(src, "app.server.ts"),
    `
    import { Layer } from "effect"
    import { Writer } from "./save.actions.server"
    export const appLayer = Layer.succeed(Writer, true)
  `,
  )
  const configured = join(src, "app.server.ts")
  const layer = readFileSync(configured, "utf8")
  writeFileSync(configured, layer + "export const routes = {}")
  expect(check().stdout).toMatch(/RoutesLayer|Layer/)
  writeFileSync(
    configured,
    layer +
      `
    import { HttpRouter, HttpServerResponse } from "effect/http"
    export const routes = HttpRouter.add("GET", "/live", HttpServerResponse.text("ok"))
    export const apiPrefixes = ["/live"]
  `,
  )
  const shared = check()
  expect(shared.status, shared.stdout + shared.stderr).toBe(0)
  writeFileSync(
    configured,
    layer +
      `
    import { Context, Effect } from "effect"
    import { HttpRouter, HttpServerResponse } from "effect/http"
    class Viewer extends Context.Service<Viewer, string>()("Viewer") {}
    export const routes = HttpRouter.add("GET", "/api/viewer", Effect.map(Viewer, name => HttpServerResponse.text(name)))
  `,
  )
  expect(check().stdout).toMatch(/These services have no Layer on the server.*Viewer/)
  writeFileSync(configured, readFileSync(configured, "utf8") + "export const services = Layer.succeed(Viewer, 'Ada')")
  const complete = check()
  expect(complete.status, complete.stdout + complete.stderr).toBe(0)

  // Check the guidance in the installed declarations, not just that tsc rejects the calls.
  writeFileSync(
    join(src, "mistakes.ts"),
    `
    import { Page } from "@adeptus/core/web"
    import { createServerEntry } from "@adeptus/core/server"
    import { Effect, Layer } from "effect"
    import { HttpRouter, HttpServerResponse } from "effect/http"
    import { Writer } from "./save.actions.server"
    import app, { edit } from "./app"
    const routes = Layer.unwrap(Effect.map(Writer, value =>
      HttpRouter.add("GET", "/api/report", HttpServerResponse.text(String(value)))))
    createServerEntry(app, { routes, appLayer: Layer.succeed(Writer, true) })
    Page.define({ path: "/link", view: (page, ui) => ui.el("a", { href: page.href(edit, {}) }) })
    Page.ref<HTMLDivElement>()((element, props, tools, signal) => Effect.void)
  `,
  )
  const diagnostics = check().stdout
  expect(diagnostics).toContain(
    "Provide route registration services with Layer.provide or read them inside the handler",
  )
  expect(diagnostics).toContain("Use page.href(page) without the extra argument")
  expect(diagnostics).toContain("For four arguments use Page.ref<Element, Capture>()")
}, 60_000)

it("typechecks the browser entry: a server-only service in a loader and a Query.define endpoint fail tsc", () => {
  const { root, src } = fixture()
  const modules = fileURLToPath(new URL("../../../../node_modules", import.meta.url))
  symlinkSync(modules, join(root, "node_modules"), "junction")
  writeFileSync(
    join(root, "tsconfig.json"),
    readFileSync(new URL("../../../create-adeptus/templates/tsconfig.json", import.meta.url)),
  )
  const check = () =>
    spawnSync(process.execPath, [join(modules, "typescript/bin/tsc"), "--noEmit", "--pretty", "false"], {
      cwd: root,
      encoding: "utf8",
    })
  const app = (client: string, queries: string) => `
    import { Query, Route } from "@adeptus/core"
    import { App, Page } from "@adeptus/core/web"
    import { Context, Effect, Layer, Schema } from "effect"
    export class Db extends Context.Service<Db, string>()("test/Db") {}
    export class Title extends Query.Service<Title>()("test/Title", { success: Schema.String, error: Schema.String }) {}
    const Plain = Query.define("test/Plain", { success: Schema.String, error: Schema.String, fetch: () => Effect.succeed("plain") })
    export const home = Page.define({
      path: "/", ssr: true, load: { success: Schema.String, run: () => Effect.gen(function*() { return yield* Db }) },
      view: (page, ui) => ui.el("p", {}, page.data),
    })
    export const queries = [${queries}]
    ${client}
    export default App.define({ pages: [home] })
  `
  writeFileSync(
    join(src, "app.ts"),
    app("", 'Query.endpoint(Title, { path: "/_data/title", onTransportError: () => "offline" })'),
  )
  syncActions(root)
  const missing = check()
  expect(missing.status).not.toBe(0)
  expect(missing.stdout).toMatch(/client\.check\.ts.*The browser has no layer for these services/s)
  writeFileSync(
    join(src, "app.ts"),
    app(
      'export const client = { provide: Layer.succeed(Db, "browser") }',
      'Query.endpoint(Title, { path: "/_data/title", onTransportError: () => "offline" })',
    ),
  )
  const provided = check()
  expect(provided.status, provided.stdout + provided.stderr).toBe(0)
  writeFileSync(
    join(src, "app.ts"),
    app(
      'export const client = { provide: Layer.succeed(Db, "browser") }',
      'Query.endpoint(Plain, { path: "/_data/plain", onTransportError: () => "offline" })',
    ),
  )
  const plain = check()
  expect(plain.status).not.toBe(0)
  expect(plain.stdout).toMatch(/client\.check\.ts.*Only Query\.Service endpoints/s)
}, 60_000)

it("uses optional request services and keeps a custom entry in control", () => {
  const { root, src, entry, index } = fixture()
  writeFileSync(join(src, "app.server.ts"), "export const services = {}")
  expect(syncActions(root)).toBe(true)
  expect(readFileSync(entry, "utf8")).toContain('import * as server from "../app.server"')
  const manual = join(src, "entry.server.ts")
  writeFileSync(manual, "custom")
  writeFileSync(join(src, "one.actions.server.ts"), "")
  expect(syncActions(root)).toBe(false)
  expect(existsSync(entry)).toBe(false)
  expect(readFileSync(index, "utf8")).toContain("one.actions.server")
  expect(readFileSync(manual, "utf8")).toBe("custom")
})

it("keeps a stable action import for manual entries and warns only when the service check is missing", () => {
  const { root, src, index, entry } = fixture()
  const manual = join(src, "entry.server.ts")
  const messages: string[] = []
  const sync = () => syncActions(root, false, (message) => messages.push(message))
  const imports = `import type { ServerCheck } from "@adeptus/core/server"
import { actions } from "./.adeptus/actions.server"
`
  writeFileSync(manual, imports)
  sync()
  expect(messages).toHaveLength(1)
  expect(messages[0]).toMatch(/ServerCheck/)
  expect(existsSync(entry)).toBe(false)
  const empty = readFileSync(index, "utf8")
  expect(empty).toContain("export const actions = [] as const")
  writeFileSync(manual, imports + 'export const serverCheck: ServerCheck<typeof app, [], typeof actions, never> = "ok"')
  const file = join(src, "save.actions.server.ts")
  writeFileSync(file, "")
  sync()
  expect(readFileSync(index, "utf8")).toContain("save.actions.server")
  unlinkSync(file)
  sync()
  expect(readFileSync(index, "utf8")).toBe(empty)
  expect(messages).toHaveLength(1)
})

it("leaves user edits and linked directories alone", () => {
  const { root, src, entry, index } = fixture()
  const group = join(src, "new.actions.server.ts")
  writeFileSync(group, "")
  const generated = join(src, ".adeptus")
  symlinkSync(root, generated, "junction")
  expect(() => syncActions(root)).toThrow(/generated source/)
  expect(existsSync(join(root, "entry.server.ts"))).toBe(false)
  unlinkSync(generated)
  syncActions(root)
  const previous = readFileSync(index, "utf8")
  const edited = readFileSync(entry, "utf8") + "// User changes"
  writeFileSync(entry, edited)
  unlinkSync(group)
  expect(() => syncActions(root)).toThrow(/Refusing to replace/)
  expect(readFileSync(entry, "utf8")).toBe(edited)
  expect(readFileSync(index, "utf8")).toBe(previous)
})

it.each(["static", "spa"] as const)("skips actions for %s output", async (output) => {
  const { root, src, entry, index } = fixture()
  writeFileSync(join(src, "one.actions.server.ts"), "")
  await resolveConfig({ root, configFile: false, plugins: [adeptus({ output })] }, "build")
  expect(existsSync(entry)).toBe(false)
  expect(existsSync(index)).toBe(false)
})

it("gives the generated entry a nonce by the command, whatever the mode or NODE_ENV", async () => {
  const { root, src } = fixture()
  writeFileSync(join(src, "app.server.ts"), "export const services = {}")
  const transformed = async (command: "build" | "serve", options: Parameters<typeof adeptus>[0] = {}) => {
    const config = await resolveConfig(
      { root, configFile: false, mode: "development", plugins: [adeptus(options)] },
      command,
    )
    const hook = config.plugins.find((plugin) => plugin.name === "adeptus")?.transform
    const transform = typeof hook === "function" ? hook : hook?.handler
    // Only the hook's environment is read: the rest of Rollup's context goes unused.
    const context = { environment: { name: "ssr" } } as unknown as ThisParameterType<NonNullable<typeof transform>>
    // A module id as Vite writes it: forward slashes on every platform.
    const id = normalizePath(root) + "/src/.adeptus/entry.server.ts"
    return transform?.call(context, readFileSync(join(src, ".adeptus/entry.server.ts"), "utf8"), id, {
      rawId: id,
      moduleType: "ts",
      attributes: {},
      phase: "evaluation",
      ssr: true,
    })
  }
  // A build run in development mode (NODE_ENV=development) still marks its scripts with a nonce.
  expect(await transformed("build")).toContain("scriptNonce: true")
  expect(await transformed("serve")).toContain("scriptNonce: false")
  expect(await transformed("build", { scriptNonce: false })).toContain("scriptNonce: false")
})

it("refuses an unbound form in the entry of an app with no server modules too", async () => {
  const { root, src } = fixture()
  writeFileSync(join(src, "entry.client.ts"), "")
  const host = join(root, "host.ts")
  writeFileSync(
    host,
    `
    export const createServerEntry = (_, options) => ({
      render: () => new Response(""),
      handleRequest: () => Response.json({ requireEveryForm: options.requireEveryForm }),
    })
  `,
  )
  const vite = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, watch: null },
    plugins: [adeptus()],
    resolve: { alias: { "@adeptus/core/server": host } },
  })
  try {
    await vite.listen()
    const answer = await fetch(vite.resolvedUrls!.local[0], { method: "POST" })
    expect(await answer.json()).toEqual({ requireEveryForm: true })
  } finally {
    await vite.close()
  }
})

it("updates a running Vite server as action modules are added, moved and deleted", async () => {
  const { root, src, entry } = fixture()
  writeFileSync(join(src, "entry.client.ts"), "")
  const host = join(root, "host.ts")
  writeFileSync(
    host,
    `
    export const createServerEntry = (_, { actions = [] }) => ({
      render: () => new Response(""),
      handleRequest: () => Response.json(actions),
    })
  `,
  )
  const vite = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, watch: null },
    plugins: [adeptus()],
    resolve: { alias: { "@adeptus/core/server": host } },
  })
  try {
    await vite.listen()
    const post = async () => (await fetch(vite.resolvedUrls!.local[0], { method: "POST" })).json()
    const file = join(src, "write.actions.server.ts")
    const moved = join(src, "save.actions.server.ts")
    expect(await post()).toEqual([])
    writeFileSync(file, 'export default ["first"]')
    vite.watcher.emit("add", file)
    expect(await post()).toEqual(["first"])
    renameSync(file, moved)
    writeFileSync(moved, 'export default ["second"]')
    vite.watcher.emit("unlink", file)
    vite.watcher.emit("add", moved)
    expect(await post()).toEqual(["second"])
    unlinkSync(moved)
    vite.watcher.emit("unlink", moved)
    expect(existsSync(entry)).toBe(false)
    expect(await post()).toEqual([])
  } finally {
    await vite.close()
  }
}, 60_000)
