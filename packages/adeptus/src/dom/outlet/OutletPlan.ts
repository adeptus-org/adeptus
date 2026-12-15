import { Array as Arr, Boolean as Bool, Match, Option, Predicate, Schema } from "effect"
import { ViewUnavailable } from "../../core/errors"
import type { LoadError } from "../../core/errors"
import type { MatchId, RouteId } from "../../core/Ids"
import type { ViewRendererShape } from "../DomView"
import { sameLayout } from "../../core/router/screen/Parts"
import { LayoutScreen, layoutsOf, ReadyScreen, Screen } from "../../core/router/screen/State"
import type { CacheKey } from "../../core/store/Store"
import { pageInfoOf } from "../../renderer/view/View"
import type { View } from "../../renderer/view/View"
import type { AnyFrameProps, AnyReadyProps, ViewTools } from "../DomView"
import type { Slot } from "../../screen/view/View"
import type { DrawnRoute } from "../DomView"
import type { Fallbacks } from "../DomView"

/**
 * What the outlet decides before it touches the document, as functions of values: what
 * is on screen and the screen to show go in, and what to keep, what to mount and what
 * to tell come out. No DOM is read or written here, so each rule is tested by itself,
 * and the outlet's `apply` only does what a plan says.
 *
 * Its data are schemas first, each type derived from its schema, and what names a
 * route, a screen or an address is the core's own field, never said again here: what
 * the core says an id is, the plan says too. What draws a view is a function, which a
 * schema can only say is one: its type says the rest.
 */

type RawScreen = typeof Screen.Type
type Failed = Extract<RawScreen, { readonly _tag: "Failed" }>
export type ScreenData<E = unknown> =
  | Exclude<RawScreen, Failed>
  | (Omit<Failed, "error"> & { readonly error: LoadError<E> | ViewUnavailable })
type ReadyData = typeof ReadyScreen.Type

// What a view shows of its route -------------------------------------------------

/** What a view on screen shows of its route, and is told of when it changes. */
export const Content = /*#__PURE__*/ Schema.Struct({
  /** The store key of its data: another when its query reads another. */
  key: ReadyScreen.fields.key,
  data: ReadyScreen.fields.data,
  /** A page's or a layout's, each with its own states: compared, never read. */
  resources: Schema.Unknown,
  search: ReadyScreen.fields.search,
})
export type Content = typeof Content.Type

export const contentOf = (from: Content): Content => ({
  key: from.key,
  data: from.data,
  resources: from.resources,
  search: from.search,
})

/** Whether a view is to be told: its data, its key, a resource or its query is another value.
 * The one rule for a page and for a layout. A change of something else in the router's
 * state (a link that loads, an action that runs) is none of a view's content. */
export const changed = (shown: Content, next: Content): boolean =>
  shown.key !== next.key ||
  shown.data !== next.data ||
  !sameEntries(shown.resources, next.resources) ||
  !sameEntries(shown.search, next.search)

/** Whether two records hold the same values under the same names. Each read of a level
 * makes its query and its resources' record anew: a layout that stays over another
 * page reads what it had, and is told nothing. */
export const sameEntries = (one: unknown, other: unknown): boolean =>
  one === other || (Predicate.isObject(one) && Predicate.isObject(other) && sameValues(Object.entries(one), other))

const sameValues = (entries: ReadonlyArray<readonly [string, unknown]>, other: object): boolean =>
  entries.length === Object.keys(other).length &&
  entries.every(([name, value]) => Object.hasOwn(other, name) && Reflect.get(other, name) === value)

/** What a view showing `shown` is told when its route now has `next`: nothing, unless it changed. */
export const told = (shown: Content, next: Content): Option.Option<Content> =>
  Option.liftPredicate(contentOf(next), (content) => changed(shown, content))

// What is on screen --------------------------------------------------------------

/** A layout on screen, as the decision reads it. */
export const MountedLayout = /*#__PURE__*/ Schema.Struct({
  routeId: LayoutScreen.fields.routeId,
  key: LayoutScreen.fields.key,
  /** What it was drawn for, when its level holds services: see `sameLayout`. */
  scoped: LayoutScreen.fields.scoped,
  params: LayoutScreen.fields.params,
  search: LayoutScreen.fields.search,
  /** Drawn without its view, whose module was not there: to be replaced once it is. */
  standIn: Schema.Boolean,
})
export type MountedLayout = typeof MountedLayout.Type

/** A route's frame on screen. */
export const MountedFrame = /*#__PURE__*/ Schema.Struct({
  routeId: ReadyScreen.fields.routeId,
  href: ReadyScreen.fields.href,
})
export type MountedFrame = typeof MountedFrame.Type

/** The page on screen: the screen it is of, by its id, and what it shows of its route
 * (only a ready one shows any). */
export const MountedPage = /*#__PURE__*/ Schema.Struct({
  screenId: ReadyScreen.fields.screenId,
  content: /*#__PURE__*/ Schema.Option(Content),
})
export type MountedPage = typeof MountedPage.Type

/** What is on screen. */
export const Mounted = /*#__PURE__*/ Schema.Struct({
  /** The layouts on screen, outermost first. */
  levels: /*#__PURE__*/ Schema.Array(MountedLayout),
  /** The page drawn: none before the first. */
  page: /*#__PURE__*/ Schema.Option(MountedPage),
  /** The frame around the page, if it is still in the document. */
  frame: /*#__PURE__*/ Schema.Option(MountedFrame),
})
export type Mounted = typeof Mounted.Type

/** The views of the routes, as the decision reads them. */
export type Lookup = (routeId: RouteId) => Option.Option<DrawnRoute>

/** A route's view of a state it may not draw, if the route says one and its code is here now. */
export const viewOf = <Props>(
  views: Lookup,
  routeId: RouteId,
  slot: (drawn: DrawnRoute) => Option.Option<Slot<Props>>,
): Option.Option<View<Props>> =>
  views(routeId).pipe(
    Option.flatMap(slot),
    Option.flatMap((said) => said.now()),
  )

// Which layouts stay -------------------------------------------------------------

/** A layout on screen stays for the same route and key. A stand-in stays only while
 * its view is still not there. */
const stays =
  (views: Lookup) =>
  ([level, layout]: readonly [MountedLayout, LayoutScreen]): boolean =>
    sameLayout(level, layout) &&
    !(level.standIn && Option.isSome(Option.flatMap(views(level.routeId), (drawn) => drawn.ready.now())))

/** How many of the layouts on screen stay, outermost first: those the screen to show
 * has too, up to the first that differs. */
export const keptLayouts = (
  levels: ReadonlyArray<MountedLayout>,
  layouts: ReadonlyArray<LayoutScreen>,
  views: Lookup,
): number => Arr.takeWhile(Arr.zip(levels, layouts), stays(views)).length

// What draws the page ------------------------------------------------------------

/** What the outlet gives a page's drawing besides the view's tools. */
export interface PageKit {
  readonly dataKey: (part: ReadyData) => CacheKey<unknown>
  /** The server's HTML for the page, if the document has it. */
  readonly adopt: Option.Option<Element>
  readonly tools: ViewTools
  /** Loads the page again. */
  readonly reload: () => void
  readonly onUpdate: AnyReadyProps["onUpdate"]
  /** The services of the level a part of the screen is drawn in. */
  readonly services: (part: { readonly matchId: MatchId }) => AnyReadyProps["services"]
}

/** A page ready to be drawn: its view chosen, and the props its state gives it. */
export type PageDraw = (kit: PageKit) => Node
/** As a schema: a function. */
const PageDraw = /*#__PURE__*/ Schema.declare((value): value is PageDraw => Predicate.isFunction(value))

/** A route's frame ready to be drawn, with the params and query of its screen. */
export type FrameDraw = (tools: ViewTools, adopt: Option.Option<Element>) => Node
const FrameDraw = /*#__PURE__*/ Schema.declare((value): value is FrameDraw => Predicate.isFunction(value))

const drawReady = <E>(
  screen: ReadyData,
  views: Lookup,
  fallbacks: Fallbacks<E>,
  renderer: ViewRendererShape,
): PageDraw =>
  Option.match(views(screen.routeId), {
    onNone:
      () =>
      ({ tools }) =>
        tools.document.createComment(`route ${screen.routeId} has no view`),
    onSome: (drawn) =>
      Option.match(drawn.ready.now(), {
        // A lazy view whose module is not here (it failed to load, or a screen that
        // could not wait for it) is drawn by the app's own view, which can try again.
        onNone:
          () =>
          ({ tools, reload, adopt }) =>
            renderer.mount(
              fallbacks.errorView,
              {
                ...tools,
                error: new ViewUnavailable({ routeId: screen.routeId, reason: "its view is not loaded" }),
                retry: Option.some(reload),
              },
              adopt,
            ),
        onSome:
          (view) =>
          ({ tools, onUpdate, adopt, dataKey, services }) => {
            const props = {
              ...tools,
              routeId: screen.routeId,
              dataKey: dataKey(screen),
              params: screen.params,
              search: screen.search,
              data: screen.data,
              resources: screen.resources,
              services: services(screen),
              under: pageInfoOf(screen),
              onUpdate,
            }
            return renderer.mount(view, props, adopt)
          },
      }),
  })

/** The view a loading screen is drawn with: its route's, else the app's. */
const loadingViewOf = <E>(
  screen: Extract<ScreenData<E>, { readonly _tag: "Loading" }>,
  views: Lookup,
  fallbacks: Fallbacks<E>,
): View<AnyFrameProps> =>
  Option.getOrElse(
    viewOf(views, screen.routeId, (drawn) => drawn.loading),
    () => fallbacks.loadingView,
  )

/** Only a load that failed can be tried again: an address that does not decode fails
 * the same way every time. Views that could not be had are the app's to draw: the
 * route's own error view may be one of them. */
const failedViewOf = <E>(
  screen: Extract<ScreenData<E>, { readonly _tag: "Failed" }>,
  views: Lookup,
  fallbacks: Fallbacks<E>,
) =>
  viewOf(views, screen.routeId, (drawn) => drawn.error).pipe(
    Option.filter(() => !Predicate.isTagged(screen.error, "ViewUnavailable")),
    Option.getOrElse(() => fallbacks.errorView),
  )

const invalidViewOf = <E>(
  screen: Extract<ScreenData<E>, { readonly _tag: "Invalid" }>,
  views: Lookup,
  fallbacks: Fallbacks<E>,
) =>
  Option.getOrElse(
    viewOf(views, screen.routeId, (drawn) => drawn.error),
    () => fallbacks.errorView,
  )

/** The view a screen's page is drawn with, as `pageOf` chooses it: none for a ready
 * screen whose view's code is not here. */
export const pageViewOf = <E>(
  screen: ScreenData<E>,
  views: Lookup,
  fallbacks: Fallbacks<NoInfer<E>>,
): Option.Option<View<never>> =>
  Match.valueTags(screen, {
    NotFound: (): Option.Option<View<never>> => Option.some(fallbacks.notFound),
    Loading: (loading) => Option.some(loadingViewOf(loading, views, fallbacks)),
    Failed: (failed) => Option.some(failedViewOf(failed, views, fallbacks)),
    Invalid: (invalid) => Option.some(invalidViewOf(invalid, views, fallbacks)),
    Ready: (ready) => Option.flatMap(views(ready.routeId), (drawn) => drawn.ready.now()),
  })

/**
 * What draws a screen's page: for each kind of screen, the route's view of that state
 * if its code is here, the app's own otherwise, with the props that state gives it.
 * Every kind of screen is answered: a new one does not compile until it is drawn.
 */
export const pageOf = <E>(
  screen: ScreenData<E>,
  views: Lookup,
  fallbacks: Fallbacks<NoInfer<E>>,
  renderer: ViewRendererShape,
): PageDraw =>
  Match.valueTags(screen, {
    NotFound:
      (screen): PageDraw =>
      ({ tools, adopt }) =>
        renderer.mount(fallbacks.notFound, { ...tools, error: screen.error }, adopt),
    Loading: (screen): PageDraw => {
      const view = loadingViewOf(screen, views, fallbacks)
      return ({ tools, adopt }) =>
        renderer.mount(view, { ...tools, params: screen.params, search: screen.search }, adopt)
    },
    Failed: (screen): PageDraw => {
      const view = failedViewOf(screen, views, fallbacks)
      return ({ tools, reload, adopt }) =>
        renderer.mount(view, { ...tools, error: screen.error, retry: Option.some(reload) }, adopt)
    },
    Invalid: (screen): PageDraw => {
      const view = invalidViewOf(screen, views, fallbacks)
      return ({ tools, adopt }) => renderer.mount(view, { ...tools, error: screen.error, retry: Option.none() }, adopt)
    },
    Ready: (screen): PageDraw => drawReady(screen, views, fallbacks, renderer),
  })

// The route's frame --------------------------------------------------------------

/** What becomes of the frame around the page when another page is drawn. */
export const FramePlan = /*#__PURE__*/ Schema.Union([
  /** The page is drawn with no frame around it: one on screen goes. */
  /*#__PURE__*/ Schema.TaggedStruct("None", {}),
  /** The frame on screen is the route's, at the same address: the page goes in its slot. */
  /*#__PURE__*/ Schema.TaggedStruct("Keep", {}),
  /** The route's frame is drawn, and the page in its slot. */
  /*#__PURE__*/ Schema.TaggedStruct("Mount", {
    ...MountedFrame.fields,
    draw: FrameDraw,
  }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type FramePlan = typeof FramePlan.Type

/** A frame is drawn with the params and query of a route's own screen: an address
 * that is no route's, or that does not decode, has none. */
const framed = Screen.isAnyOf(["Loading", "Ready", "Failed"])

export const frameOf = (
  screen: ScreenData,
  mounted: Option.Option<MountedFrame>,
  views: Lookup,
  renderer: ViewRendererShape,
): FramePlan =>
  Option.liftPredicate(screen, framed).pipe(
    Option.flatMap((own) =>
      Option.map(
        viewOf(views, own.routeId, (drawn) => drawn.frame),
        (view) =>
          Bool.match(
            Option.exists(mounted, (frame) => frame.routeId === own.routeId && frame.href === own.href),
            {
              onTrue: (): FramePlan => ({ _tag: "Keep" }),
              onFalse: (): FramePlan => ({
                _tag: "Mount",
                routeId: own.routeId,
                href: own.href,
                draw: (tools, adopt) =>
                  renderer.mount(view, { ...tools, params: own.params, search: own.search }, adopt),
              }),
            },
          ),
      ),
    ),
    Option.getOrElse((): FramePlan => ({ _tag: "None" })),
  )

// The plan -----------------------------------------------------------------------

/** What the outlet does for a state of the router. */
export const Plan = /*#__PURE__*/ Schema.Union([
  /** The page on screen stays, under the layouts it has: nothing of it is mounted,
   * and it is told its content if that changed. Its frame is drawn again around it
   * when the address it was drawn for is another (a search of the same screen). */
  /*#__PURE__*/ Schema.TaggedStruct("Keep", {
    layouts: /*#__PURE__*/ Schema.Array(LayoutScreen),
    tell: /*#__PURE__*/ Schema.Option(Content),
    frame: FramePlan,
  }),
  /** Another page is drawn, under the first `kept` layouts on screen; the rest of
   * `layouts` are mounted anew. */
  /*#__PURE__*/ Schema.TaggedStruct("Mount", {
    layouts: /*#__PURE__*/ Schema.Array(LayoutScreen),
    kept: Schema.Number,
    frame: FramePlan,
    draw: PageDraw,
    content: /*#__PURE__*/ Schema.Option(Content),
  }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type Plan = typeof Plan.Type

/** What a screen's page shows of its route: only a ready one shows any. */
const pageContent: (screen: ScreenData) => Option.Option<Content> = Screen.matchOrElse(
  { Ready: (ready) => Option.some(contentOf(ready)) },
  () => Option.none(),
)

/**
 * Decides what the outlet does to show `screen` over what is `mounted`.
 *
 * The page stays when it is the same screen (by its id) under the same layouts: it is
 * then told its content, if that is another, and its frame is drawn for the address
 * it is at now, if that is another. Otherwise it is drawn anew, under the
 * layouts that stay; a layout that changes takes the frame and the page under it.
 */
export const plan = <E>(
  mounted: Mounted,
  screen: ScreenData<E>,
  views: Lookup,
  fallbacks: Fallbacks<NoInfer<E>>,
  renderer: ViewRendererShape,
): Plan => {
  const layouts = layoutsOf(screen)
  const kept = keptLayouts(mounted.levels, layouts, views)
  const sameLayouts = kept === mounted.levels.length && kept === layouts.length
  const content = pageContent(screen)
  const shown = Option.filter(mounted.page, (page) => sameLayouts && page.screenId === screen.screenId)
  return Option.match(shown, {
    onSome: (page): Plan => ({
      _tag: "Keep",
      layouts,
      tell: Option.flatMap(content, (next) =>
        Option.match(page.content, {
          onNone: () => Option.some(next),
          onSome: (was) => told(was, next),
        }),
      ),
      frame: frameOf(screen, mounted.frame, views, renderer),
    }),
    onNone: (): Plan => ({
      _tag: "Mount",
      layouts,
      kept,
      // A layout that changed took the frame with it.
      frame: frameOf(
        screen,
        Option.filter(mounted.frame, () => sameLayouts),
        views,
        renderer,
      ),
      draw: pageOf(screen, views, fallbacks, renderer),
      content,
    }),
  })
}
