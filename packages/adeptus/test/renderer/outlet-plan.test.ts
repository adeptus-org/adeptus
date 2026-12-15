import { drawnSlots } from "../../src/screen/view/ViewRegistry"
import { key as cacheKey } from "../../src/core/store/Store"
// @vitest-environment happy-dom
// What the outlet decides, tested with values alone: no outlet is mounted here, and
// the document only makes the nodes the views answer with.
import { Context, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { DataKey, MatchId, ScreenId } from "../../src/core/Ids"
import { InvalidRouteParams, LoadFailedSchema, RouteNotFound } from "../../src/core/errors"
import type { LayoutScreen, Screen } from "../../src/core/router/screen/State"
import type { ViewRendererShape } from "../../src/dom/DomView"
import { renderer as templateRenderer } from "../../src/renderer/template"
import { Views } from "../../src/web/advanced"
import {
  changed,
  frameOf,
  FramePlan,
  keptLayouts,
  Mounted as MountedSchema,
  pageOf,
  Plan,
  plan,
  told,
} from "../../src/dom/outlet/OutletPlan"
import type { Lookup, Mounted, PageKit } from "../../src/dom/outlet/OutletPlan"
import type { Fallbacks } from "../../src/dom/DomView"
import { templateRenderer as template } from "../../src/renderer/template/adapter"
import { dom } from "../../src/renderer/view/ViewFunctions"
import type { AnyFrameProps, ErrorViewProps, ViewTools } from "../../src/dom/DomView"
import type { AnyRouteView } from "../../src/dom/DomView"

type ScreenData = typeof Screen.Type

// Views that say which of them drew, as a text node -----------------------------

const text = (value: string): Node => document.createTextNode(value)
const named = (name: string) => () => text(name)
const retried = (props: ErrorViewProps<unknown>) =>
  Option.match(props.retry, { onNone: () => "final", onSome: () => "retry" })
const fallbacks: Fallbacks = {
  notFound: dom(named("app:notFound")),
  errorView: dom((props: ErrorViewProps<unknown>) => text(`app:error:${props.error._tag}:${retried(props)}`)),
  loadingView: dom(named("app:loading")),
}
const tools: ViewTools = {
  url: new URL("https://app.test/"),
  signal: new AbortController().signal,
  document,
  services: Context.empty(),
  linkState: () => undefined,
  navigate: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  urlAt: () => Option.none(),
  href: () => "/",
  actionState: () => undefined,
  submitState: () => undefined,
  onPage: () => undefined,
  beforePage: () => undefined,
  retryResource: () => undefined,
  run: () => undefined,
  follow: () => undefined,
  store: { update: () => undefined, invalidate: () => undefined },
}
const kit: PageKit = {
  dataKey: (part) => cacheKey(part.key, Schema.Unknown),
  tools,
  reload: () => undefined,
  onUpdate: () => undefined,
  adopt: Option.none(),
  services: () => Context.empty(),
}
const drawn = (node: Node) => node.textContent

const table = (entries: Readonly<Record<string, AnyRouteView>>): Lookup => {
  const views = new Map(Object.entries(entries).map(([id, view]) => [id, drawnSlots(id, view)]))
  return (id) => Option.fromNullishOr(views.get(id))
}
const never = Views.lazy<never>(() => new Promise<never>(() => undefined))

// Screens ----------------------------------------------------------------------

const layout = (
  routeId: string,
  key = routeId,
  data: unknown = routeId,
  scoped = false,
  search: Record<string, unknown> = {},
): LayoutScreen => ({
  routeId,
  matchId: MatchId.make(routeId.length),
  key: DataKey.make(key),
  params: {},
  search,
  data,
  resources: {},
  scoped,
})
const search = {}
const resources = {}
const ready = (
  screenId: number,
  routeId: string,
  layouts: ReadonlyArray<LayoutScreen> = [],
  data: unknown = "data",
): ScreenData => ({
  _tag: "Ready",
  screenId: ScreenId.make(screenId),
  matchId: MatchId.make(screenId),
  href: `/${routeId}`,
  key: DataKey.make(routeId),
  routeId,
  params: {},
  search,
  data,
  layouts,
  resources,
})
const loading = (screenId: number, routeId: string, layouts: ReadonlyArray<LayoutScreen> = []): ScreenData => ({
  _tag: "Loading",
  screenId: ScreenId.make(screenId),
  href: `/${routeId}`,
  routeId,
  params: {},
  search,
  layouts,
})
const notFound: ScreenData = {
  _tag: "NotFound",
  screenId: ScreenId.make(9),
  href: "/nowhere",
  routeId: null,
  error: new RouteNotFound({ href: "/nowhere" }),
}
const invalid: ScreenData = {
  _tag: "Invalid",
  screenId: ScreenId.make(8),
  href: "/page/x",
  routeId: "page",
  error: new InvalidRouteParams({ path: "/page/:id", fields: ["id"] }),
}

const nothing: Mounted = { levels: [], page: Option.none(), frame: Option.none() }
const level = (routeId: string, standIn = false, scoped = false, search: Record<string, unknown> = {}) => ({
  routeId,
  key: DataKey.make(routeId),
  standIn,
  scoped,
  params: {},
  search,
})
const content = (screen: ScreenData) =>
  screen._tag === "Ready"
    ? Option.some({ key: screen.key, data: screen.data, resources: screen.resources, search: screen.search })
    : Option.none()
const showing = (screen: ScreenData, levels: Mounted["levels"] = []): Mounted => ({
  levels,
  page: Option.some({ screenId: screen.screenId, content: content(screen) }),
  frame: Option.none(),
})

describe("which layouts stay", () => {
  const views = table({ app: { ready: named("app") }, team: { ready: named("team") }, later: { ready: never } })

  it("keeps the layouts both screens share, up to the first that differs", () => {
    expect(keptLayouts([level("app"), level("team")], [layout("app"), layout("team")], views)).toBe(2)
    expect(keptLayouts([level("app"), level("team")], [layout("app"), layout("other")], views)).toBe(1)
    expect(keptLayouts([level("app"), level("team")], [layout("app")], views)).toBe(1)
    expect(keptLayouts([level("app")], [layout("app", "another key")], views)).toBe(0)
    expect(keptLayouts([], [layout("app")], views)).toBe(0)
  })

  it("keeps a scoped layout across search but replaces it when its params change", () => {
    const current = level("app", false, true, { tab: "a" })
    const next = layout("app", "app", "app", true, { tab: "b" })
    expect(keptLayouts([current], [next], views)).toBe(1)
    expect(keptLayouts([current], [{ ...next, params: { org: "other" } }], views)).toBe(0)
    // One that holds none stays while its key does, whatever its query.
    expect(
      keptLayouts(
        [level("app", false, false, { tab: "a" })],
        [layout("app", "app", "app", false, { tab: "b" })],
        views,
      ),
    ).toBe(1)
  })

  it("keeps a stand-in only while its view is still not there", () => {
    expect(keptLayouts([level("later", true)], [layout("later")], views)).toBe(1)
    expect(keptLayouts([level("app", true)], [layout("app")], views)).toBe(0)
  })
})

describe("what a view is told", () => {
  const shown = { key: DataKey.make("page"), data: { n: 1 }, resources, search }

  it("says nothing while its data, resources and query are the same values", () => {
    expect(changed(shown, { ...shown })).toBe(false)
    expect(Option.isNone(told(shown, { ...shown }))).toBe(true)
  })

  it("says its content when its data is another value, or its resources or its query hold another", () => {
    expect(changed(shown, { ...shown, data: { n: 1 } })).toBe(true)
    expect(changed(shown, { ...shown, resources: { ...resources, late: { _tag: "Loading" } } })).toBe(true)
    expect(changed(shown, { ...shown, search: { ...search, tab: "notes" } })).toBe(true)
    expect(told(shown, { ...shown, data: 2 })).toEqual(Option.some({ key: shown.key, data: 2, resources, search }))
  })

  it("says its content when its query led to another key, even with data equal to what it shows", () => {
    expect(changed(shown, { ...shown, key: DataKey.make("page?q=a") })).toBe(true)
  })

  it("says nothing of a query or of resources read anew that hold what they held", () => {
    // Each read of a level makes both records anew: a layout that stays reads the same.
    expect(changed(shown, { ...shown, resources: { ...resources }, search: { ...search } })).toBe(false)
  })
})

describe("what draws a page", () => {
  const views = table({
    page: {
      ready: named("page:ready"),
      loading: named("page:loading"),
      error: (props: ErrorViewProps<unknown>) => text(`page:error:${retried(props)}`),
    },
    bare: { ready: named("bare:ready") },
    lazy: { ready: never, loading: never, error: never },
  })
  const failed = (routeId: string): ScreenData => ({
    _tag: "Failed",
    screenId: ScreenId.make(7),
    href: `/${routeId}`,
    routeId,
    params: {},
    search,
    layouts: [],
    error: new LoadFailedSchema({ routeId, error: "offline" }),
  })

  it("draws each kind of screen with the route's view of that state", () => {
    expect(drawn(pageOf(ready(1, "page"), views, fallbacks, template)(kit))).toBe("page:ready")
    expect(drawn(pageOf(loading(2, "page"), views, fallbacks, template)(kit))).toBe("page:loading")
    expect(drawn(pageOf(failed("page"), views, fallbacks, template)(kit))).toBe("page:error:retry")
    expect(drawn(pageOf(invalid, views, fallbacks, template)(kit))).toBe("page:error:final")
    expect(drawn(pageOf(notFound, views, fallbacks, template)(kit))).toBe("app:notFound")
  })

  it("draws with the app's own views what a route does not draw itself", () => {
    expect(drawn(pageOf(loading(2, "bare"), views, fallbacks, template)(kit))).toBe("app:loading")
    expect(drawn(pageOf(failed("bare"), views, fallbacks, template)(kit))).toBe("app:error:LoadFailed:retry")
  })

  it("draws with the app's own views a lazy view whose code is not here", () => {
    expect(drawn(pageOf(loading(2, "lazy"), views, fallbacks, template)(kit))).toBe("app:loading")
    expect(drawn(pageOf(failed("lazy"), views, fallbacks, template)(kit))).toBe("app:error:LoadFailed:retry")
    // A page whose own view is not here can be tried again.
    expect(drawn(pageOf(ready(1, "lazy"), views, fallbacks, template)(kit))).toBe("app:error:ViewUnavailable:retry")
  })

  it("mounts route and fallback views with the selected renderer and the candidate to adopt", () => {
    const adopt = document.createElement("section")
    const renderer: ViewRendererShape = {
      ...templateRenderer,
      mount(view, props, existing) {
        expect(existing).toEqual(Option.some(adopt))
        adopt.replaceChildren(templateRenderer.mount(view, props, Option.none()))
        return adopt
      },
    }
    for (const screen of [
      ready(1, "page"),
      loading(2, "page"),
      failed("page"),
      invalid,
      notFound,
      loading(3, "bare"),
      failed("bare"),
      ready(4, "lazy"),
    ]) {
      const result = plan(nothing, screen, views, fallbacks, renderer)
      expect(result._tag === "Mount" && result.draw({ ...kit, adopt: Option.some(adopt) })).toBe(adopt)
    }
  })

  it("leaves a note in place of a route that has no views at all", () => {
    expect(drawn(pageOf(ready(1, "unknown"), views, fallbacks, template)(kit))).toBe("route unknown has no view")
  })
})

describe("the route's frame", () => {
  const frame = (props: AnyFrameProps) => text(`frame:${Object.keys(props.params).length}`)
  const views = table({
    framed: { ready: named("ready"), frame },
    plain: { ready: named("ready") },
    page: { ready: named("ready"), frame },
  })

  it("is drawn for a route's own screen, and kept at the same address", () => {
    expect(frameOf(loading(1, "framed"), Option.none(), views, template)).toMatchObject({
      _tag: "Mount",
      routeId: "framed",
      href: "/framed",
    })
    expect(frameOf(ready(2, "framed"), Option.some({ routeId: "framed", href: "/framed" }), views, template)._tag).toBe(
      "Keep",
    )
    expect(
      frameOf(ready(2, "framed"), Option.some({ routeId: "framed", href: "/framed?other" }), views, template)._tag,
    ).toBe("Mount")
    expect(frameOf(ready(2, "framed"), Option.some({ routeId: "page", href: "/framed" }), views, template)._tag).toBe(
      "Mount",
    )
  })

  it("is drawn again around a page that stays at another address of the same screen", () => {
    const screen = ready(2, "framed")
    const at = (href: string): Mounted => ({ ...showing(screen), frame: Option.some({ routeId: "framed", href }) })
    expect(plan(at("/framed"), screen, views, fallbacks, template)).toMatchObject({
      _tag: "Keep",
      frame: { _tag: "Keep" },
    })
    expect(plan(at("/framed?tab=a"), screen, views, fallbacks, template)).toMatchObject({
      _tag: "Keep",
      frame: { _tag: "Mount", href: "/framed" },
    })
  })

  it("mounts a frame with the selected renderer on both a new page and a retained one", () => {
    const adopt = document.createElement("section")
    const screen = ready(2, "framed")
    const renderer: ViewRendererShape = {
      ...templateRenderer,
      mount: (view, props, existing) =>
        Option.getOrElse(existing, () => templateRenderer.mount(view, props, Option.none())),
    }
    for (const mounted of [nothing, showing(screen)]) {
      const result = plan(mounted, screen, views, fallbacks, renderer)
      expect(result.frame._tag === "Mount" && result.frame.draw(tools, Option.some(adopt))).toBe(adopt)
    }
  })

  it("is none for a route without one, an address that does not decode, and no route", () => {
    expect(frameOf(ready(1, "plain"), Option.none(), views, template)._tag).toBe("None")
    expect(frameOf(invalid, Option.none(), views, template)._tag).toBe("None")
    expect(frameOf(notFound, Option.none(), views, template)._tag).toBe("None")
  })
})

describe("the plan", () => {
  const views = table({
    app: { ready: named("app") },
    page: { ready: named("page") },
    other: { ready: named("other") },
  })

  it("mounts the first screen under its layouts", () => {
    const first = plan(nothing, ready(1, "page", [layout("app")]), views, fallbacks, template)
    expect(first).toMatchObject({ _tag: "Mount", kept: 0, frame: { _tag: "None" } })
  })

  it("is the data its schemas describe, whatever it decides", () => {
    const screen = ready(1, "page", [layout("app")])
    const mounted = showing(screen, [level("app")])
    expect(Schema.is(MountedSchema)(mounted)).toBe(true)
    expect(Schema.is(Plan)(plan(nothing, screen, views, fallbacks, template))).toBe(true)
    expect(Schema.is(Plan)(plan(mounted, ready(1, "page", [layout("app")], "newer"), views, fallbacks, template))).toBe(
      true,
    )
    expect(Schema.is(FramePlan)(frameOf(screen, Option.none(), views, template))).toBe(true)
    // What decides nothing is no plan.
    expect(Schema.is(Plan)({ _tag: "Mount", kept: 0 })).toBe(false)
  })

  it("keeps the same screen under the same layouts, and says nothing when nothing of it changed", () => {
    const screen = ready(1, "page", [layout("app")])
    const same = plan(showing(screen, [level("app")]), { ...screen }, views, fallbacks, template)
    expect(same._tag).toBe("Keep")
    expect(same).toMatchObject({ tell: Option.none() })
  })

  it("keeps the same screen and tells it its new content", () => {
    const screen = ready(1, "page", [layout("app")])
    const next = ready(1, "page", [layout("app")], "newer")
    expect(plan(showing(screen, [level("app")]), next, views, fallbacks, template)).toMatchObject({
      _tag: "Keep",
      tell: Option.some({ data: "newer", resources, search }),
    })
  })

  it("mounts another screen under the layouts that stay", () => {
    const next = plan(
      showing(ready(1, "page", [layout("app")]), [level("app")]),
      ready(2, "other", [layout("app")]),
      views,
      fallbacks,
      template,
    )
    expect(next).toMatchObject({ _tag: "Mount", kept: 1 })
  })

  it("draws a loading screen under the layouts it kept, and its page under them after", () => {
    const loads = plan(
      showing(ready(1, "page", [layout("app")]), [level("app")]),
      loading(2, "other", [layout("app")]),
      views,
      fallbacks,
      template,
    )
    expect(loads).toMatchObject({ _tag: "Mount", kept: 1 })
    const arrives = plan(
      showing(loading(2, "other", [layout("app")]), [level("app")]),
      ready(3, "other", [layout("app")]),
      views,
      fallbacks,
      template,
    )
    expect(arrives).toMatchObject({ _tag: "Mount", kept: 1 })
  })

  it("mounts the same screen again when a layout around it changed", () => {
    const screen = ready(1, "page", [layout("app")])
    const moved = plan(
      showing(screen, [level("app")]),
      ready(1, "page", [layout("app", "another key")]),
      views,
      fallbacks,
      template,
    )
    expect(moved).toMatchObject({ _tag: "Mount", kept: 0 })
    const gone = plan(showing(screen, [level("app")]), ready(1, "page", []), views, fallbacks, template)
    expect(gone).toMatchObject({ _tag: "Mount", kept: 0 })
  })

  it("does not keep a frame under a layout that changed", () => {
    const framed = table({ app: { ready: named("app") }, page: { ready: named("page"), frame: named("frame") } })
    const screen = ready(1, "page", [layout("app")])
    const mounted: Mounted = {
      ...showing(screen, [level("app")]),
      frame: Option.some({ routeId: "page", href: "/page" }),
    }
    expect(plan(mounted, ready(2, "page", [layout("app")]), framed, fallbacks, template)).toMatchObject({
      frame: { _tag: "Keep" },
    })
    expect(plan(mounted, ready(2, "page", [layout("app", "another key")]), framed, fallbacks, template)).toMatchObject({
      frame: { _tag: "Mount" },
    })
  })
})
