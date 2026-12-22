// An application stays on the framework's practices: the rules of `@adeptus/core/lint`, each
// with what it refuses and with the code nearest to it that it must leave alone.
import { describe, expect, it } from "vitest"
import { RuleTester } from "vite-plus/lint/plugins-dev"
import { recommended } from "../../src/lint"
import { rules } from "../../src/lint/rules"

RuleTester.describe = describe
RuleTester.it = it

it("turns every rule on in the recommended set", () => {
  expect(Object.keys(recommended).toSorted()).toEqual(
    Object.keys(rules)
      .map((name) => `adeptus-app/${name}`)
      .toSorted(),
  )
})

new RuleTester().run("no-built-href", rules["no-built-href"], {
  valid: [
    `el("a", { href: page.href(trail, { name }) }, name)`,
    // An address written whole, another site's, a fragment and the server's files.
    `el("a", { href: "/about" }, "About")`,
    "el('a', { href: `/about` }, 'About')",
    `el("a", { href: "https://example.com/" + name })`,
    `el("a", { href: "//cdn.example.com/" + name })`,
    "el('a', { href: `#${section.id}` })",
    `const head = { links: [{ rel: "canonical", href: "/trails/" + name }] }`,
    `el("a", { href: "/reports/" + id + ".pdf", download: "" })`,
    // A name this file does not show the value of.
    `el("a", { href })`,
    `const f = (href) => el("a", { href })`,
    `nav.go(href)`,
    `items.go("a/" + b)`,
  ],
  invalid: [
    { code: `el("a", { href: "/trails/" + name }, name)`, errors: [{ messageId: "built" }] },
    { code: "ui.el('a', { href: `/trails/${name}?tab=map` })", errors: [{ messageId: "built" }] },
    { code: "ui.el('a', { href: `/${slug}` })", errors: [{ messageId: "built" }] },
    { code: `ui.el("a", { href: "/a/" + b + "/" + c })`, errors: [{ messageId: "built" }] },
    { code: `ui.el("a", { href: q ? "/search?q=" + q : "/search" })`, errors: [{ messageId: "built" }] },
    { code: `const href = "/trails/" + name; el("a", { href })`, errors: [{ messageId: "built" }] },
    { code: "const run = () => nav.go(`/trails/${name}`, { history: 'replace' })", errors: [{ messageId: "built" }] },
    { code: `tools.navigate("/slides/" + next)`, errors: [{ messageId: "built" }] },
    { code: `Route.redirect("/login?from=" + url.pathname)`, errors: [{ messageId: "built" }] },
  ],
})

new RuleTester().run("no-browser-navigation", rules["no-browser-navigation"], {
  valid: [
    `nav.go(href, { history: "replace" })`,
    // A document loaded on purpose, as the Sessions guide does after a sign-in.
    `location.assign("/account")`,
    `location.reload()`,
    `const path = location.pathname`,
    // The app's own names.
    `const history = makeHistory(); history.back()`,
    `import { history } from "./model"; history.go(1)`,
    `const f = (location) => { location.href = "/a" }`,
    `state.location.href = "/a"`,
  ],
  invalid: [
    { code: `history.pushState({}, "", href)`, errors: [{ messageId: "history" }] },
    { code: `window.history.replaceState(null, "", href)`, errors: [{ messageId: "history" }] },
    { code: `const back = () => history.back()`, errors: [{ messageId: "history" }] },
    { code: `location.href = "/trails"`, errors: [{ messageId: "location" }] },
    { code: `window.location.href = href`, errors: [{ messageId: "location" }] },
    { code: `window.location = href`, errors: [{ messageId: "location" }] },
    { code: `document.location.search = "?q=" + q`, errors: [{ messageId: "location" }] },
  ],
})

new RuleTester().run("no-fetch-in-view", rules["no-fetch-in-view"], {
  valid: [
    `Page.define({ path: "/", load: () => Effect.tryPromise(() => fetch("/api")), view })`,
    `Page.define({ path: "/", load: { success, run: () => Effect.tryPromise({ try: () => fetch("/api") }) } })`,
    `const feed = Layer.effect(Feed, Effect.sync(() => new EventSource("/events")))`,
    `Page.component({}, (_, { api }, ui) => ui.el("p", { on: { click: () => api.fetch() } }))`,
    `import { fetch } from "./api"; Page.component({}, () => fetch("x"))`,
  ],
  invalid: [
    { code: `Page.define({ path: "/", view: (_, ui) => { fetch("/api") } })`, errors: [{ messageId: "fetch" }] },
    {
      code: `Page.component({}, (_, __, ui) => ui.el("p", { on: { click: () => Effect.promise(() => fetch("/api")) } }))`,
      errors: [{ messageId: "fetch" }],
    },
    // A ref's factory is called twice.
    {
      code: `const live = Page.ref()((node) => Effect.sync(() => { const s = new EventSource("/events") }))`,
      errors: [{ messageId: "live" }],
    },
    {
      code: `Page.component({ state: () => ({ socket: new window.WebSocket(url) }) }, draw)`,
      errors: [{ messageId: "live" }],
    },
  ],
})

new RuleTester().run("no-browser-in-loader", rules["no-browser-in-loader"], {
  valid: [
    `Page.define({ path: "/", load: ({ url }) => read(url.pathname), view: () => window.innerWidth })`,
    // Names of members, options and parameters, not the globals.
    `Page.define({ path: "/", load: ({ params }) => read({ location: params.location }) })`,
    `Page.define({ path: "/", params: { document: Schema.String }, load: ({ params: { document } }) => read(document) })`,
    `const width = window.innerWidth`,
    `Layer.effect(Theme, Effect.sync(() => localStorage.getItem("theme")))`,
    `const options = { load: () => localStorage.getItem("theme") }`,
  ],
  invalid: [
    {
      code: `Page.define({ path: "/", load: () => Effect.sync(() => localStorage.getItem("draft")) })`,
      errors: [{ messageId: "browser", data: { name: "localStorage", option: "load" } }],
    },
    {
      code: `Page.define({ path: "/", load: { success, run: () => read(window.location.search) }, ssr: true })`,
      errors: [{ messageId: "browser", data: { name: "window", option: "load" } }],
    },
    {
      code: `App.layout({ path: "/", guard: () => (document.cookie ? Effect.void : Route.redirect("/login")) })`,
      errors: [{ messageId: "browser", data: { name: "document", option: "guard" } }],
    },
    {
      code: `Query.define("app/Me", { success, fetch: () => read(navigator.language) })`,
      errors: [{ messageId: "browser", data: { name: "navigator", option: "fetch" } }],
    },
  ],
})

new RuleTester().run("no-run-in-view", rules["no-run-in-view"], {
  valid: [
    `Page.component({}, (_, { bag }, ui) => ui.el("p", { on: { click: () => bag.show } }))`,
    // An observer calls back outside any Effect.
    `Page.ref()((node) => Effect.sync(() => new ResizeObserver(() => Effect.runSync(fit)).observe(node)))`,
    `const fiber = Effect.runFork(program)`,
    `Page.define({ path: "/", load: () => Effect.runtime() })`,
  ],
  invalid: [
    {
      code: `Page.component({}, (_, { bag }, ui) => ui.el("p", { on: { click: () => Effect.runFork(bag.show) } }))`,
      errors: [{ messageId: "run", data: { name: "Effect.runFork" } }],
    },
    {
      code: `Page.component({}, (_, { bag }, ui) => toggle.render({ onCheckedChange: (v) => bag.set(v).pipe(Effect.runPromise) }, draw))`,
      errors: [{ messageId: "run" }],
    },
    { code: `Page.define({ path: "/", view: () => Effect.runSync(read) })`, errors: [{ messageId: "run" }] },
  ],
})

new RuleTester().run("no-module-state", rules["no-module-state"], {
  valid: [
    `const trails = ["Calima", "Dapa"]`,
    `const bySlug = new Map(products.map((p) => [p.slug, p])); const find = (slug) => bySlug.get(slug)`,
    // Filled while the module loads, then only read.
    `const names = new Set(); names.add("a"); const has = (name) => names.has(name)`,
    `let port = 80; if (secure) port = 443; export const url = () => "http://localhost:" + port`,
    // One constant answer, computed when it is first read.
    `let points; export const land = () => (points ??= compute())`,
    `const make = Effect.gen(function* () { let count = 0; const add = () => { count++ }; return add })`,
    `const make = Effect.gen(function* () { return yield* SubscriptionRef.make(0) })`,
    `const initial = SubscriptionRef.make(0)`,
  ],
  invalid: [
    { code: `let user; export const signIn = (next) => { user = next }`, errors: [{ messageId: "state" }] },
    { code: `export let visits = 0; const visit = () => visits++`, errors: [{ messageId: "state" }] },
    {
      code: `const cache = new Map(); export const save = (id, value) => cache.set(id, value)`,
      errors: [{ messageId: "state", data: { name: "cache" } }],
    },
    { code: `const cart = Effect.runSync(SubscriptionRef.make([]))`, errors: [{ messageId: "state" }] },
    { code: `export const count = Ref.makeUnsafe(0)`, errors: [{ messageId: "state" }] },
    { code: `const typed = MutableRef.make("")`, errors: [{ messageId: "state" }] },
  ],
})

new RuleTester().run("no-tag-chain", rules["no-tag-chain"], {
  valid: [
    `const head = (page) => (page._tag === "Ready" ? { title: page.data } : {})`,
    `if (page._tag === "Failed") { stop() } else { go() }`,
    `const idle = state._tag === "Idle" || state._tag === "Succeeded" ? 1 : 2`,
    // Two values, or a second question about something else.
    `const a = link._tag === "Loading" ? 1 : page._tag === "Ready" ? 2 : 3`,
    `const a = link._tag === "Loading" ? 1 : open ? 2 : 3`,
    `switch (event.key) { case "Enter": submit() }`,
    `Match.valueTags(page, { Ready: ready, Failed: failed })`,
  ],
  invalid: [
    {
      code: `const a = s._tag === "Pending" ? 1 : s._tag === "Failed" ? 2 : 3`,
      errors: [{ messageId: "chain", data: { value: "s" } }],
    },
    // One report for a chain, however long.
    {
      code: `if (s._tag === "A") a(); else if (s._tag === "B" || s._tag === "C") b(); else if (s._tag === "D") d()`,
      errors: [{ messageId: "chain" }],
    },
    {
      code: `switch (page.error._tag) { case "NotFound": a(); break; default: b() }`,
      errors: [{ messageId: "chain", data: { value: "page.error" } }],
    },
  ],
})

new RuleTester().run("no-random-id", rules["no-random-id"], {
  valid: [
    `Button.local({ id: "remove-" + id })`,
    `ui.el("section", { id: section.id })`,
    // An id of data, and one made when an event happens.
    `store.add({ id: crypto.randomUUID() })`,
    `ui.el("p", { on: { click: () => store.add({ id: crypto.randomUUID() }) } })`,
  ],
  invalid: [
    { code: `Button.local({ id: "b-" + Math.random() })`, errors: [{ messageId: "random" }] },
    { code: "Input.local({ id: `field-${crypto.randomUUID()}` })", errors: [{ messageId: "random" }] },
    { code: `ui.el("section", { id: "s" + next++ })`, errors: [{ messageId: "random" }] },
  ],
})

new RuleTester().run("data-before-view", rules["data-before-view"], {
  valid: [
    `Page.define({ path: "/", query: () => read, head: (page) => title(page), view: (page, ui) => draw(page) })`,
    `Page.define({ path: "/", head: () => ({ title: "Trails" }), load: read, view: (page) => draw(page) })`,
    // A view declared elsewhere has its own types.
    `Page.define({ path: "/", view: trailView, load: read })`,
    `Page.define({ path: "/", view: (page) => draw(page) })`,
    // TypeScript knows this data in any order: the read takes nothing, or declares its schema.
    `Page.define({ path: "/", view: (page) => draw(page), query: () => read })`,
    `Page.define({ path: "/", view: (page) => draw(page), load: { staleTime, run: () => read } })`,
    `Page.define({ path: "/", actions: ({ action }) => ({}), load: { success, run: ({ params }) => read(params) } })`,
    `Page.define({ path: "/", view: (page) => draw(page), load: { ...contract, run: ({ params }) => read(params) } })`,
  ],
  invalid: [
    {
      code: `Page.define({ path: "/", view: (page) => draw(page), query: ({ params }) => read(params) })`,
      errors: [{ messageId: "order", data: { source: "query", reader: "view" } }],
    },
    {
      code: `App.layout({ path: "/", head: (page) => title(page), load: ({ search }) => read(search), view: (page) => draw(page) })`,
      errors: [{ messageId: "order", data: { source: "load", reader: "head" } }],
    },
    {
      code: `Page.define({ path: "/", actions: ({ action }) => ({}), load: { staleTime, run: ({ params }) => read(params) } })`,
      errors: [{ messageId: "order", data: { source: "load", reader: "actions" } }],
    },
  ],
})
