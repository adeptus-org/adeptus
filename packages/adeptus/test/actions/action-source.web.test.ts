// @vitest-environment happy-dom
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import type { ActionStatus } from "../../src"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { WebRouter } from "../../src/web"
import type { SubmitStatus } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}

// The web: the element that sent an action says how it goes, by itself.

it("marks the button that sent an action, and only it, while it runs and when it fails", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      const item = Route.define({
        id: "item",
        load: () => Effect.succeed("item"),
        actions: ({ action }) => ({
          favorite: action({ run: () => Effect.andThen(Deferred.await(gate), Effect.fail(new Refused())) }),
        }),
      })
      const told: Array<SubmitStatus["_tag"]> = []
      const states: Array<SubmitStatus> = []
      let heart!: Element
      let toggle!: Element
      const site = WebRouter.define({
        router: routerOf([{ path: "/item", route: item }]),
        pages: {
          item: {
            views: {
              ready: (props) => {
                const form = document.createElement("form")
                heart = document.createElement("button")
                toggle = document.createElement("button")
                form.append(heart, toggle)
                props.submitState(heart, (state) => {
                  told.push(state._tag)
                  states.push(state)
                })
                return form
              },
            },
          },
        },
      })
      const host = document.createElement("main")
      const memory = yield* Navigation.makeMemory("https://app.test/item")
      const context = yield* Layer.build(
        WebRouter.layer(site, { root: host }).pipe(
          Layer.provide(
            WebRouter.platform({
              cache: Caches.memory,
              navigation: Layer.succeed(Navigation.Navigation, memory.backend),
            }),
          ),
        ),
      )
      const router = yield* Effect.provide(wholeRouter(site.router), context)
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const data = new FormData()
      data.set("intent", "favorite")
      const sent = yield* Effect.forkChild(Effect.exit(router.submit("/item", data, heart)))
      yield* Effect.promise(() => expect.poll(() => heart.getAttribute("data-router-action")).toBe("pending"))
      expect(heart.getAttribute("aria-busy")).toBe("true")
      expect(toggle.hasAttribute("data-router-action")).toBe(false)
      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(sent)
      expect(heart.getAttribute("data-router-action")).toBe("failed")
      expect(heart.hasAttribute("aria-busy")).toBe(false)
      expect(told).toEqual(["Idle", "Pending", "Refused"])
      // Each says only what its case knows: the fields while it runs, and the action's own error once it refused.
      expect(states[0]).toEqual({ _tag: "Idle" })
      expect(states[1]).toEqual({ _tag: "Pending", input: {} })
      expect(states[2]).toMatchObject({ _tag: "Refused", input: {}, error: new Refused(), retry: expect.any(Function) })
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))

it("emits Succeeded with input and result on both submitState and actionState, including repeated runs", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const firstGate = yield* Deferred.make<void>()
      const secondGate = yield* Deferred.make<void>()
      let runs = 0
      const item = Route.define({
        id: "item",
        load: () => Effect.succeed("item"),
        actions: ({ action }) => ({
          save: action({
            run: () => Effect.andThen(Deferred.await(++runs === 1 ? firstGate : secondGate), Effect.succeed("saved")),
          }),
        }),
      })
      const submitStates: Array<SubmitStatus> = []
      const actionStates: Array<ActionStatus<string>> = []
      let saveButton!: HTMLButtonElement
      const site = WebRouter.define({
        router: routerOf([{ path: "/item", route: item }]),
        pages: {
          item: {
            views: {
              ready: (props) => {
                const form = document.createElement("form")
                saveButton = document.createElement("button")
                form.append(saveButton)
                props.submitState(saveButton, (state) => {
                  submitStates.push(state)
                })
                props.actionState(item, "save", (state) => {
                  actionStates.push(state)
                })
                return form
              },
            },
          },
        },
      })
      const host = document.createElement("main")
      const memory = yield* Navigation.makeMemory("https://app.test/item")
      const context = yield* Layer.build(
        WebRouter.layer(site, { root: host }).pipe(
          Layer.provide(
            WebRouter.platform({
              cache: Caches.memory,
              navigation: Layer.succeed(Navigation.Navigation, memory.backend),
            }),
          ),
        ),
      )
      const router = yield* Effect.provide(wholeRouter(site.router), context)
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))

      // First run
      const first = new FormData()
      first.set("intent", "save")
      first.set("title", "First")
      const sent1 = yield* Effect.forkChild(router.submit("/item", first, saveButton))
      yield* Effect.promise(() => expect.poll(() => submitStates.at(-1)?._tag).toBe("Pending"))
      yield* Deferred.succeed(firstGate, undefined)
      yield* Fiber.join(sent1)
      yield* Effect.promise(() => expect.poll(() => submitStates.at(-1)?._tag).toBe("Succeeded"))

      // Second run on the same button fires Pending -> Succeeded again
      const second = new FormData()
      second.set("intent", "save")
      second.set("title", "Second")
      const sent2 = yield* Effect.forkChild(router.submit("/item", second, saveButton))
      yield* Effect.promise(() => expect.poll(() => submitStates.length).toBe(4))
      yield* Deferred.succeed(secondGate, undefined)
      yield* Fiber.join(sent2)
      yield* Effect.promise(() => expect.poll(() => submitStates.length).toBe(5))

      expect(submitStates).toEqual([
        { _tag: "Idle" },
        { _tag: "Pending", input: { title: "First" } },
        { _tag: "Succeeded", input: { title: "First" }, result: "saved" },
        { _tag: "Pending", input: { title: "Second" } },
        { _tag: "Succeeded", input: { title: "Second" }, result: "saved" },
      ])
      expect(actionStates).toEqual([
        { _tag: "Idle" },
        { _tag: "Pending", input: { title: "First" } },
        { _tag: "Succeeded", input: { title: "First" }, result: "saved" },
        { _tag: "Pending", input: { title: "Second" } },
        { _tag: "Succeeded", input: { title: "Second" }, result: "saved" },
      ])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
