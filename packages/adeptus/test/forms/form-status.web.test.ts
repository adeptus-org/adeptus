// @vitest-environment happy-dom
// A component follows a form by its FormAction contract: the latest run, on the page
// shown, of the action a page or layout declares with it.
import { Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { Page, RouterStatus, WebRouter } from "../../src/web"
import { routerOf, routerIn } from "../support/router"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const platformAt = (href: string) =>
  Layer.mergeAll(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(href) }), headless)

// Live: the DOM is drawn behind the router, and polled on the real clock.
it.live("follows the run of the action declared with a contract, whatever its intent", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)
    const gate = yield* Deferred.make<number>()
    const rename = FormAction.define({
      input: Schema.Struct({ name: Schema.String }),
      success: Schema.Number,
      error: Schema.String,
    })
    const Saved = Page.component(
      { uses: { status: RouterStatus }, follows: ({ status }) => ({ action: status.form(rename) }) },
      (_props: {}, _services, { el }, { action }) =>
        el("p", { "data-status": "" }, action._tag === "Succeeded" ? `Saved ${action.result}` : action._tag),
    )
    const profile = Route.define({
      id: "profile",
      load: () => Effect.succeed("Ready"),
      actions: ({ action }) => ({
        retitle: action({ ...rename, run: () => Deferred.await(gate) }),
        other: action({ run: () => Effect.succeed("other") }),
      }),
    })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: profile }]),
      pages: {
        profile: {
          views: { ready: Page.template(profile, (_p, ui) => ui.el("form", { method: "post" }, Saved(ui, {}))) },
        },
      },
    })
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (mounted) => mounted.close,
    )
    const shown = () => root.querySelector("[data-status]")?.textContent
    const send = (intent: string) => {
      const data = new FormData()
      data.set("intent", intent)
      data.set("name", "Cap")
      return data
    }
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    expect(shown()).toBe("Idle")
    const submission = yield* Effect.forkChild(router.submit("/", send("retitle")))
    yield* Effect.promise(() => expect.poll(shown).toBe("Pending"))
    yield* Deferred.succeed(gate, 7)
    yield* Fiber.join(submission)
    yield* Effect.promise(() => expect.poll(shown).toBe("Saved 7"))
    // Another action of the same page is not the form's.
    yield* router.submit("/", send("other"))
    expect(shown()).toBe("Saved 7")
  }),
)
