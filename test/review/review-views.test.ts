// @vitest-environment happy-dom
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src/router"
import { Navigation, Store } from "../../src/router/advanced"
import { Outlet, Views } from "../../src/router/web/advanced"

// Comprobación positiva del tipado. La vista por nombre requiere más de lo que retorna el loader.
interface Project { title?: string }
const readProject: Effect.Effect<Project> = Effect.succeed({})
const renderTitle = (props: { data: { title: string } }): Node =>
  document.createTextNode(props.data.title.toUpperCase())
it("tsc rechaza la vista por nombre incompatible", () => {
  const project = Route.define("/project",{id:"project",load:()=>readProject})
  // @ts-expect-error El loader puede devolver un proyecto sin título.
  Views.make<typeof project>({project:{view:{ready:renderTitle}}})
})

it("un layout recibe el recurso que su propia vista tiene garantizado por tipos", () => {
  const renders: string[] = []
  const child = Route.define("/p/c",{id:"c",load:()=>Effect.succeed("c")})
  const layout = Route.define("/p", {id:"p",load:()=>Effect.succeed("p"),children:[child],
    resources:()=>({label:Effect.succeed("padre")})})
  const views = Views.make<typeof layout | typeof child>({
    c:{view:{ready:()=>document.createTextNode("c")}},
    p:{view:{ready:props=>{
      renders.push(props.resources.label._tag)
      const frame=document.createElement("div")
      frame.append(document.createElement("section"))
      frame.firstElementChild!.setAttribute("data-router-outlet","")
      return frame
    }}},
  })
  return Effect.runPromise(Effect.gen(function*() {
    const router=yield* Router.make({routes:[layout]})
    yield* Effect.promise(()=>expect.poll(()=>router.snapshot().screen._tag).toBe("Ready"))
    yield* Outlet.mount(router,document.createElement("main"),views,{loadingView:()=>document.createTextNode("…"),errorView:()=>document.createTextNode("error"),notFound:()=>document.createTextNode("404")})
    expect(renders[0]).toBeDefined()
  }).pipe(Effect.scoped,Effect.provide(Store.layerMemory),Effect.provide(Navigation.layerMemory("https://app.test/p/c"))))
})
