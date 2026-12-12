// @vitest-environment happy-dom
import { Context, Effect, Option, Schema } from "effect"
import { expect, it } from "vite-plus/test"
import type { Page, ViewTools } from "effect-router/web"
import { catalogView } from "../src/app/catalog/catalog.view"
import { catalog } from "../src/app/catalog/routes"
import { renderer as templateRenderer } from "effect-router/renderer/template"
import { atlasId, ProjectId, type ProjectCard } from "../src/app/projects/domain"
import { app } from "../src/app/app"
import { project } from "../src/app/projects/routes"

it("reconciles catalog membership and row subscriptions across updates", () => {
  const id = Schema.decodeUnknownSync(ProjectId)
  const atlas: ProjectCard = { id: atlasId, title: "Atlas", artwork: "atlas", discipline: "Atlas" }
  const orbita: ProjectCard = { id: id("aaada226-9e99-4df9-9448-c613bdd6b3c9"), title: "Órbita", artwork: "orbita", discipline: "Órbita" }
  const prisma: ProjectCard = { id: id("19da2070-e637-420d-8aa3-92d5c2554914"), title: "Prisma", artwork: "prisma", discipline: "Prisma" }
  const lifetime = new AbortController()
  const signals = new Map<string, AbortSignal>()
  let update!: Parameters<Page.Props<typeof catalog, "ready">["onUpdate"]>[0]
  const noop = () => {}
  const at = new URL("https://app.test")
  const host = document.createElement("main")
  host.append(templateRenderer.mount(catalogView, {
    url: new URL("https://app.test"), signal: lifetime.signal, document, data: [atlas, orbita],
    params: {}, resources: {}, search: {}, dataKey: catalog.cacheKey({ params: {}, search: {}, url: new URL("https://app.test/") }), navigate: noop,
    // The demo app's own links: the view draws them where it mounts its routes.
    href: app.href as ViewTools["href"],
    linkState: (href, _notify, options) => signals.set(href, options!.until!),
    actionState: noop, submitState: noop, onPage: noop, beforePage: noop, back: noop, forward: noop, urlAt: () => Option.none(),
    under: { routeId: catalog.id, href: "/", params: {} }, retryResource: noop,
    run: (job) => void Effect.runFork(job, { signal: lifetime.signal }), follow: noop, services: Context.empty(), store: { update: noop, invalidate: noop },
    onUpdate: (notify) => { update = notify },
  }, Option.none()))
  const row = host.querySelector('[data-project="atlas"]')!
  const titles = () => Array.from(host.querySelectorAll(".project-title"), (n) => n.textContent)
  update({ data: [prisma, { ...atlas, title: "Atlas II" }], resources: {}, search: {}, url: at })
  expect(titles()).toEqual(["Prisma", "Atlas II"])
  expect(host.querySelector('[data-project="atlas"]')).toBe(row)
  expect(signals.get(app.href(project, { id: orbita.id }))?.aborted).toBe(true)
  expect(signals.get(app.href(project, { id: prisma.id }))?.aborted).toBe(false)
  update({ data: [], resources: {}, search: {}, url: at })
  expect(host.querySelector(".project-list")!.textContent).toBe("Ningún proyecto coincide.")
  expect(signals.get(app.href(project, { id: prisma.id }))?.aborted).toBe(true)
  update({ data: [atlas], resources: {}, search: {}, url: at })
  expect(titles()).toEqual(["Atlas"])
  lifetime.abort()
  expect(signals.get(app.href(project, { id: atlas.id }))?.aborted).toBe(true)
})
