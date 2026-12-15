import { Context, Effect } from "effect"
import { expectTypeOf } from "vitest"
import { Route } from "../../src"
import { Page } from "../../src/web"

class Camera extends Context.Service<Camera, { readonly zoom: (scale: number) => void }>()("types/Camera") {}

const map = Page.elementResource<HTMLCanvasElement>()((canvas, tools, signal) => {
  expectTypeOf(canvas).toEqualTypeOf<HTMLCanvasElement>()
  expectTypeOf(tools.document).toEqualTypeOf<Document>()
  expectTypeOf(signal).toEqualTypeOf<AbortSignal>()
  return Effect.acquireRelease(Effect.service(Camera), () => Effect.void)
})
expectTypeOf(map).toEqualTypeOf<Page.ElementResource<HTMLCanvasElement, Camera["Service"], Camera>>()
expectTypeOf(map.use((camera) => camera.zoom(2))).toEqualTypeOf<Effect.Effect<void>>()
// @ts-expect-error The resource type comes from the acquisition.
map.bind((camera) => camera.zoom("2"))
// @ts-expect-error The ref must handle acquisition errors in its own scope.
Page.elementResource<HTMLCanvasElement>()(() => Effect.fail("failed"))

const route = Route.define({ id: "camera", load: () => Effect.void })
const view = Page.template(route, (_, ui) => ui.el("canvas", { ref: map.bind((camera) => camera.zoom(1)) }))
expectTypeOf<ReturnType<NonNullable<(typeof view)["~clientNeeds"]>>>().toEqualTypeOf<Camera>()
expectTypeOf<ReturnType<NonNullable<(typeof view)["~needs"]>>>().toEqualTypeOf<never>()
// @ts-expect-error Only a canvas can be handed to this resource.
Page.template(route, (_, ui) => ui.el("div", { ref: map.bind((camera) => camera.zoom(1)) }))
