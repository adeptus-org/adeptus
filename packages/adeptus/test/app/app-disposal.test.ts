// @vitest-environment happy-dom
// What the app is asked lives in the app's scope.
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { AppDisposed, start, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"

it("interrupts what is under way when the app is disposed, and refuses what comes after", async () => {
  let open: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (open = resolve))
  let written = false
  const page = Route.define({
    id: "page",
    load: () => Effect.succeed(0),
    actions: ({ action }) => ({
      save: action({
        run: () =>
          Effect.andThen(
            Effect.promise(() => gate),
            Effect.sync(() => (written = true)),
          ),
      }),
    }),
  })
  const app = await start(
    WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { page: { views: { ready: () => document.createTextNode("page") } } },
    }),
    {
      root: document.createElement("main"),
      cache: Caches.memory,
      navigation: Navigation.layerMemory("https://app.test/"),
    },
  )
  await expect.poll(() => app.snapshot().screen._tag).toBe("Ready")
  const acting = app.act(page, "save", app.router.tree.href(page)).catch((error) => error)
  await new Promise((resolve) => setTimeout(resolve, 5))
  await app.dispose()
  open()
  expect(await acting).toBeInstanceOf(AppDisposed)
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(written).toBe(false)
  await expect(app.navigate("/")).rejects.toBeInstanceOf(AppDisposed)
})
