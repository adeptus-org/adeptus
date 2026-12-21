// @vitest-environment happy-dom
import { Context, Effect, Option, Schema } from "effect"
import { expect, it } from "vite-plus/test"
import { Navigator } from "@adeptus/core/web"
import type { Page, ViewTools } from "@adeptus/core/web"
import { catalogView } from "../src/app/catalog/catalog.view"
import { catalog } from "../src/app/catalog/routes"
import { renderer as templateRenderer } from "@adeptus/core/renderer/template"
import { atlasId, ProjectId, type ProjectCard } from "../src/app/projects/domain"
import { app } from "../src/app/app"
import { project } from "../src/app/projects/routes"

it("reconciles catalog membership and row subscriptions across updates", () => {
  const id = Schema.decodeUnknownSync(ProjectId)
  const atlas: ProjectCard = { id: atlasId, title: "Atlas", artwork: "atlas", discipline: "Atlas" }
  const orbit: ProjectCard = {
    id: id("aaada226-9e99-4df9-9448-c613bdd6b3c9"),
    title: "Orbit",
    artwork: "orbita",
    discipline: "Orbit",
  }
  const prism: ProjectCard = {
    id: id("19da2070-e637-420d-8aa3-92d5c2554914"),
    title: "Prism",
    artwork: "prisma",
    discipline: "Prism",
  }
  const lifetime = new AbortController()
  const signals = new Map<string, AbortSignal>()
  let update!: Parameters<Page.Props<typeof catalog, "ready">["onUpdate"]>[0]
  const noop = () => {}
  const at = new URL("https://app.test")
  const dataKey = catalog.cacheKey({ params: {}, search: {}, url: new URL("https://app.test/") })
  const host = document.createElement("main")
  host.append(
    templateRenderer.mount(
      catalogView,
      {
        url: new URL("https://app.test"),
        signal: lifetime.signal,
        document,
        data: [atlas, orbit],
        params: {},
        resources: {},
        search: {},
        routeId: catalog.id,
        dataKey,
        navigate: noop,
        // The demo app's own links: the view draws them where it mounts its routes.
        href: app.href as ViewTools["href"],
        linkState: (href, _notify, options) => signals.set(href, options!.until!),
        actionState: noop,
        submitState: noop,
        onPage: noop,
        beforePage: noop,
        back: noop,
        forward: noop,
        urlAt: () => Option.none(),
        under: { routeId: catalog.id, href: "/", params: {} },
        retryResource: noop,
        run: (job) => void Effect.runFork(job, { signal: lifetime.signal }),
        follow: noop,
        // A card's retry navigates: none of this test's cards does.
        services: Context.make(Navigator, {
          go: () => Effect.void,
          back: Effect.void,
          forward: Effect.void,
          urlAt: () => Option.none(),
          block: () => Effect.void,
        }),
        store: { update: noop, invalidate: noop },
        onUpdate: (notify) => {
          update = notify
        },
      },
      Option.none(),
    ),
  )
  const row = host.querySelector('[data-project="atlas"]')!
  const titles = () => Array.from(host.querySelectorAll(".project-title"), (n) => n.textContent)
  update({ data: [prism, { ...atlas, title: "Atlas II" }], resources: {}, search: {}, url: at, dataKey })
  expect(titles()).toEqual(["Prism", "Atlas II"])
  expect(host.querySelector('[data-project="atlas"]')).toBe(row)
  expect(signals.get(app.href(project, { id: orbit.id }))?.aborted).toBe(true)
  expect(signals.get(app.href(project, { id: prism.id }))?.aborted).toBe(false)
  update({ data: [], resources: {}, search: {}, url: at, dataKey })
  expect(host.querySelector(".project-list")!.textContent).toBe("No projects match your search.")
  expect(signals.get(app.href(project, { id: prism.id }))?.aborted).toBe(true)
  update({ data: [atlas], resources: {}, search: {}, url: at, dataKey })
  expect(titles()).toEqual(["Atlas"])
  lifetime.abort()
  expect(signals.get(app.href(project, { id: atlas.id }))?.aborted).toBe(true)
})
