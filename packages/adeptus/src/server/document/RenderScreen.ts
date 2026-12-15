import { Effect, Match, Option } from "effect"
import type { Context } from "effect"
import type { MatchId, RouteId } from "../../core/Ids"
import type { ResourceState } from "../../core/route/Route"
import { bindingOf, publish } from "../../core/query/PublishedResource"
import { LoadDefect } from "../../core/errors"
import { address } from "../../core/router/reads/Addresses"
import type { ViewKey } from "../../core/router/reads/Addresses"
import type { LayoutScreen } from "../../core/router/screen/State"
import { noSlots, viewScope } from "../../renderer/Markers"
import type { RenderId, ViewKind } from "../../renderer/Markers"
import type { RegionWriter, ServerView, ServerViewInput, ServerViewTarget } from "../../renderer/view/ViewRenderer"
import type { ViewRendererShape } from "../../dom/DomView"
import type { Lookup, ScreenData } from "../../dom/outlet/OutletPlan"
import type { Fallbacks } from "../../dom/DomView"
import { pageInfoOf } from "../../renderer/view/View"
import type { View } from "../../renderer/view/View"
import type { ErrorViewProps, ViewTools } from "../../dom/DomView"
import type { Slot } from "../../screen/view/View"
import type { DrawnRoute } from "../../dom/DomView"

export type ResourceStates = Record<string, ResourceState<unknown, unknown>>
export type RouteRegion = RegionWriter & { readonly routeId: RouteId }

type ScreenFields<S> = S extends unknown ? Omit<S, "screenId" | "href"> : never
export type DocumentScreen<E = unknown> = ScreenFields<ScreenData<E>>

export const loadingResources = (part: Pick<LayoutScreen, "resources">): ResourceStates =>
  Object.fromEntries(
    Object.entries(part.resources).map(([name, state]) => {
      const loading = { _tag: "Loading" } as const
      return [
        name,
        Option.match(bindingOf(state), { onNone: () => loading, onSome: (binding) => publish(binding, loading) }),
      ]
    }),
  )

/** Views written for a render: their HTML, and the regions of theirs that stream. */
export interface Drawn {
  readonly html: string
  readonly regions: ReadonlyArray<RouteRegion>
}

/** `inner` written into `wrap`'s slot: none if either is not written. */
const around = <E, R>(
  inner: Option.Option<Drawn>,
  wrap: (html: string) => Effect.Effect<Option.Option<Drawn>, E, R>,
): Effect.Effect<Option.Option<Drawn>, E, R> =>
  Option.match(inner, {
    onNone: () => Effect.succeedNone,
    onSome: (drawn) =>
      Effect.map(
        wrap(drawn.html),
        Option.map((outer) => ({ html: outer.html, regions: [...drawn.regions, ...outer.regions] })),
      ),
  })

/** The layouts around a screen's page, outermost first: a ready or failed screen's. */
const layoutsAround = (screen: DocumentScreen): ReadonlyArray<LayoutScreen> =>
  Match.valueTags(screen, {
    Ready: (ready) => ready.layouts,
    Failed: (failed) => failed.layouts,
    Loading: () => [],
    Invalid: () => [],
    NotFound: () => [],
  })

/** Only a screen drawn by the request's router has mounted levels. */
export interface MountedViews {
  readonly resources: ReadonlyMap<RouteId, ResourceStates>
  readonly dataKey: ViewKey
  readonly servicesOf: (part: { readonly matchId: MatchId }) => Context.Context<never>
}

/** Compose the same page, frame and outer layouts that the browser mounts. Only
 * the resource states whose query values can ship are visible to the renderer. None
 * if any of them is not written: the client draws the screen. */
export const writeScreen = /*#__PURE__*/ Effect.fnUntraced(function* <E>(
  renderer: ViewRendererShape,
  screen: DocumentScreen<E>,
  lookup: Lookup,
  fallbacks: Fallbacks<E>,
  tools: Pick<ViewTools, "href" | "url" | "services">,
  render: RenderId,
  mounted: Option.Option<MountedViews>,
) {
  const draw = <Input extends ServerViewInput>(
    view: Option.Option<ServerView<NoInfer<Input>>>,
    kind: ViewKind,
    routeId: Option.Option<RouteId>,
    input: Input,
    slots: ServerViewTarget["slots"] = noSlots,
  ) =>
    Option.match(view, {
      onNone: () => Effect.succeedNone,
      onSome: (one) =>
        Effect.map(
          renderer.render(one, input, { render, scope: viewScope(kind, routeId), slots }),
          Option.map((written): Drawn => ({
            html: written.html,
            regions: Option.match(routeId, {
              onNone: () => [],
              onSome: (id) => written.regions.map((region) => ({ ...region, routeId: id })),
            }),
          })),
        ),
    })
  const drawn = Option.flatMap(Option.fromNullishOr(screen.routeId), lookup)
  /** The page this document shows, as each layout around it is told of it. */
  const under = pageInfoOf({ ...screen, href: address(tools.url) })
  /** The route's own view of a state it may not draw, if its code is here. */
  const own = <P>(slot: (route: DrawnRoute) => Option.Option<Slot<P>>): Option.Option<View<P>> =>
    Option.flatMap(drawn, (route) => Option.flatMap(slot(route), (said) => said.now()))
  const ready = (
    part: Omit<LayoutScreen, "scoped">,
    kind: "page" | "layout",
    slots: ServerViewTarget["slots"] = noSlots,
  ) =>
    Option.match(mounted, {
      onNone: () => Effect.succeedNone,
      onSome: ({ dataKey, resources, servicesOf }) =>
        draw(
          Option.flatMap(lookup(part.routeId), (route) => route.ready.now()),
          kind,
          Option.some(part.routeId),
          {
            _tag: "Ready",
            ...tools,
            routeId: part.routeId,
            params: part.params,
            search: part.search,
            data: part.data,
            dataKey: dataKey(part),
            resources: Option.getOrElse(Option.fromNullishOr(resources.get(part.routeId)), () =>
              loadingResources(part),
            ),
            services: servicesOf(part),
            under,
          },
          slots,
        ),
    })
  const failed = (
    routeId: RouteId,
    error: ErrorViewProps<E>["error"],
    retry: Option.Option<() => void>,
    view: Option.Option<View<ErrorViewProps<unknown>>>,
  ) =>
    draw(
      Option.orElse(view, () => Option.some(fallbacks.errorView)),
      "page",
      Option.some(routeId),
      { _tag: "Failed", ...tools, error, retry },
    )
  const page = yield* Match.valueTags(screen, {
    NotFound: (found) =>
      draw(Option.some(fallbacks.notFound), "page", Option.none(), { _tag: "NotFound", ...tools, error: found.error }),
    // A bad address fails the same way every time: nothing to try again.
    Invalid: (invalid) =>
      failed(
        invalid.routeId,
        invalid.error,
        Option.none(),
        own((route) => route.error),
      ),
    // Views that could not be had are the app's to draw: the route's own error view may be one of them.
    Failed: (failure) =>
      failed(
        failure.routeId,
        Match.value(failure.error).pipe(
          Match.tag("LoadDefect", () => LoadDefect.fromServer(failure.routeId)),
          Match.orElse((error) => error),
        ),
        Option.some(() => {}),
        Option.filter(
          own((route) => route.error),
          () => failure.error._tag !== "ViewUnavailable",
        ),
      ),
    Loading: (loading) =>
      draw(
        Option.orElse(
          own((route) => route.loading),
          () => Option.some(fallbacks.loadingView),
        ),
        "page",
        Option.some(loading.routeId),
        {
          _tag: "Frame",
          ...tools,
          params: loading.params,
          search: loading.search,
        },
      ),
    Ready: (shown) => ready(shown, "page"),
  })
  // The route's frame goes around a page of its own: not an address no route has, or one that does not decode.
  const frameOf = (own: {
    readonly routeId: RouteId
    readonly params: LayoutScreen["params"]
    readonly search: LayoutScreen["search"]
  }) =>
    Option.match(
      Option.flatMap(drawn, (route) => Option.flatMap(route.frame, (said) => said.now())),
      {
        onNone: () => Effect.succeed(page),
        onSome: (view) =>
          around(page, (html) =>
            draw(
              Option.some(view),
              "frame",
              Option.some(own.routeId),
              {
                _tag: "Frame",
                ...tools,
                params: own.params,
                search: own.search,
              },
              { outlet: Option.none(), frame: Option.some(html) },
            ),
          ),
      },
    )
  const framed = yield* Match.valueTags(screen, {
    Loading: frameOf,
    Ready: frameOf,
    Failed: frameOf,
    Invalid: () => Effect.succeed(page),
    NotFound: () => Effect.succeed(page),
  })
  return yield* Effect.reduce(
    layoutsAround(screen).toReversed(),
    () => framed,
    (inner, layout) =>
      around(inner, (html) => ready(layout, "layout", { outlet: Option.some(html), frame: Option.none() })),
  )
})
