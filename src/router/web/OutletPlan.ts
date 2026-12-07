import { Array as Arr, Boolean as Bool, Data, Option } from "effect"
import { ViewUnavailable } from "../core/errors"
import type { RouteNotFound } from "../core/errors"
import type { Values } from "../core/Route"
import { layoutsOf, Screen } from "../core/Router"
import type { LayoutScreen, ReadyScreen } from "../core/Router"
import { key as storeKey } from "../core/Store"
import type { AnyFrameProps, AnyReadyProps, DrawnRoute, ErrorViewProps, Slot, View, ViewTools } from "./View"

/**
 * What the outlet decides before it touches the document, as functions of values: what
 * is on screen and the screen to show go in, and what to keep, what to mount and what
 * to tell come out. No DOM is read or written here, so each rule is tested by itself,
 * and the outlet's `apply` only does what a plan says.
 */

type ScreenData = typeof Screen.Type
type ReadyData = typeof ReadyScreen.Type

// What a view shows of its route -------------------------------------------------

/** What a view on screen shows of its route, and is told of when it changes. */
export interface Content {
  readonly data: unknown
  readonly resources: unknown
  readonly search: Values
}

export const contentOf = (from: Content): Content => ({ data: from.data, resources: from.resources, search: from.search })

/** Whether a view is to be told: its data, a resource or its query is another value.
 * The one rule for a page and for a layout. A change of something else in the router's
 * state (a link that loads, an action that runs) is none of a view's content. */
export const changed = (shown: Content, next: Content): boolean =>
  shown.data !== next.data || shown.resources !== next.resources || shown.search !== next.search

/** What a view showing `shown` is told when its route now has `next`: nothing, unless it changed. */
export const told = (shown: Content, next: Content): Option.Option<Content> =>
  Option.liftPredicate(contentOf(next), (content) => changed(shown, content))

// What is on screen --------------------------------------------------------------

/** A layout on screen, as the decision reads it. */
export interface MountedLayout {
  readonly routeId: string
  readonly key: string
  /** Drawn without its view, whose module was not there: to be replaced once it is. */
  readonly standIn: boolean
}

/** A route's frame on screen. */
export interface MountedFrame {
  readonly routeId: string
  readonly href: string
}

export interface Mounted {
  /** The layouts on screen, outermost first. */
  readonly levels: ReadonlyArray<MountedLayout>
  /** The screen whose page is drawn, by its id: none before the first, or after its
   * layouts changed. */
  readonly page: Option.Option<{ readonly screenId: number; readonly content: Option.Option<Content> }>
  /** The frame around the page, if it is still in the document. */
  readonly frame: Option.Option<MountedFrame>
}

/** The views of the routes, as the decision reads them. */
export type Lookup = (routeId: string | null) => DrawnRoute | undefined

/** The view of a slot, if its code is here now. */
const here = <Props>(slot: Slot<Props> | undefined): Option.Option<View<Props>> => Option.fromNullishOr(slot?.now())

// Which layouts stay -------------------------------------------------------------

/** A layout on screen stays for the same route and key. A stand-in stays only while
 * its view is still not there. */
const stays = (views: Lookup) => ([level, layout]: readonly [MountedLayout, LayoutScreen]): boolean =>
  level.routeId === layout.routeId && level.key === layout.key &&
  !(level.standIn && Option.isSome(here(views(level.routeId)?.ready)))

/** How many of the layouts on screen stay, outermost first: those the screen to show
 * has too, up to the first that differs. */
export const keptLayouts = (levels: ReadonlyArray<MountedLayout>, layouts: ReadonlyArray<LayoutScreen>, views: Lookup): number =>
  Arr.takeWhile(Arr.zip(levels, layouts), stays(views)).length

// What draws the page ------------------------------------------------------------

/** What the outlet gives a page's drawing besides the view's tools. */
export interface PageKit {
  readonly tools: ViewTools
  /** Loads the page again. */
  readonly reload: () => void
  readonly onUpdate: AnyReadyProps["onUpdate"]
}

/** A page ready to be drawn: its view chosen, and the props its state gives it. */
export type PageDraw = (kit: PageKit) => Node

/** The app's own views, for what a route does not draw itself. */
export interface Fallbacks {
  readonly notFound: View<ViewTools & { readonly error: RouteNotFound }>
  readonly errorView: View<ErrorViewProps<unknown>>
  readonly loadingView: View<ViewTools>
}

const drawReady = (screen: ReadyData, views: Lookup, fallbacks: Fallbacks): PageDraw =>
  Option.match(Option.fromNullishOr(views(screen.routeId)), {
    onNone: () => ({ tools }) => tools.document.createComment(`route ${screen.routeId} has no view`),
    onSome: (drawn) =>
      Option.match(here(drawn.ready), {
        // A lazy view whose module is not here (it failed to load, or a screen that
        // could not wait for it) is drawn by the app's own view, which can try again.
        onNone: () => ({ tools, reload }) =>
          fallbacks.errorView({
            ...tools,
            error: new ViewUnavailable({ routeId: screen.routeId, reason: "its view is not loaded" }),
            retry: reload,
          }),
        onSome: (view) => ({ tools, onUpdate }) =>
          view({
            ...tools,
            dataKey: storeKey(screen.key),
            params: screen.params,
            search: screen.search,
            data: screen.data,
            resources: screen.resources,
            onUpdate,
          }),
      }),
  })

/**
 * What draws a screen's page: for each kind of screen, the route's view of that state
 * if its code is here, the app's own otherwise, with the props that state gives it.
 * Every kind of screen is answered: a new one does not compile until it is drawn.
 */
export const pageOf = (screen: ScreenData, views: Lookup, fallbacks: Fallbacks): PageDraw =>
  Screen.match(screen, {
    NotFound: (found): PageDraw => ({ tools }) => fallbacks.notFound({ ...tools, error: found.error }),
    Loading: (loading): PageDraw => {
      const view: View<AnyFrameProps> = Option.getOrElse(here(views(loading.routeId)?.loading), () => fallbacks.loadingView)
      return ({ tools }) => view({ ...tools, params: loading.params, search: loading.search })
    },
    // Only a load that failed can be tried again: an address that does not decode
    // fails the same way every time.
    Failed: (failed): PageDraw => {
      const view = Option.getOrElse(here(views(failed.routeId)?.error), () => fallbacks.errorView)
      return ({ tools, reload }) => view({ ...tools, error: failed.error, retry: reload })
    },
    Invalid: (invalid): PageDraw => {
      const view = Option.getOrElse(here(views(invalid.routeId)?.error), () => fallbacks.errorView)
      return ({ tools }) => view({ ...tools, error: invalid.error, retry: null })
    },
    Ready: (ready): PageDraw => drawReady(ready, views, fallbacks),
  })

// The route's frame --------------------------------------------------------------

/** What becomes of the frame around the page when another page is drawn. */
export type FramePlan = Data.TaggedEnum<{
  /** The page is drawn with no frame around it: one on screen goes. */
  None: {}
  /** The frame on screen is the route's, at the same address: the page goes in its slot. */
  Keep: {}
  /** The route's frame is drawn, and the page in its slot. */
  Mount: {
    readonly view: View<AnyFrameProps>
    readonly routeId: string
    readonly href: string
    readonly params: Values
    readonly search: Values
  }
}>
export const FramePlan = Data.taggedEnum<FramePlan>()

/** A frame is drawn with the params and query of a route's own screen: an address
 * that is no route's, or that does not decode, has none. */
const framed = Screen.isAnyOf(["Loading", "Ready", "Failed"])

export const frameOf = (screen: ScreenData, mounted: Option.Option<MountedFrame>, views: Lookup): FramePlan =>
  Option.liftPredicate(screen, framed).pipe(
    Option.flatMap((own) =>
      Option.map(here(views(own.routeId)?.frame), (view) =>
        Bool.match(Option.exists(mounted, (frame) => frame.routeId === own.routeId && frame.href === own.href), {
          onTrue: () => FramePlan.Keep(),
          onFalse: () => FramePlan.Mount({ view, routeId: own.routeId, href: own.href, params: own.params, search: own.search }),
        })
      )
    ),
    Option.getOrElse(() => FramePlan.None()),
  )

// The plan -----------------------------------------------------------------------

/** What the outlet does for a state of the router. */
export type Plan = Data.TaggedEnum<{
  /** The page on screen stays, under the layouts it has: nothing is mounted, and the
   * page is told its content if that changed. */
  Keep: {
    readonly layouts: ReadonlyArray<LayoutScreen>
    readonly tell: Option.Option<Content>
  }
  /** Another page is drawn, under the first `kept` layouts on screen; the rest of
   * `layouts` are mounted anew. */
  Mount: {
    readonly layouts: ReadonlyArray<LayoutScreen>
    readonly kept: number
    readonly frame: FramePlan
    readonly draw: PageDraw
    readonly content: Option.Option<Content>
  }
}>
export const Plan = Data.taggedEnum<Plan>()

/** What a screen's page shows of its route: only a ready one shows any. */
const pageContent: (screen: ScreenData) => Option.Option<Content> = Screen.matchOrElse(
  { Ready: (ready) => Option.some(contentOf(ready)) },
  () => Option.none(),
)

/**
 * Decides what the outlet does to show `screen` over what is `mounted`.
 *
 * The page stays when it is the same screen (by its id) under the same layouts: it is
 * then told its content, if that is another. Otherwise it is drawn anew, under the
 * layouts that stay; a layout that changes takes the frame and the page under it.
 */
export const plan = (mounted: Mounted, screen: ScreenData, views: Lookup, fallbacks: Fallbacks): Plan => {
  const layouts = layoutsOf(screen)
  const kept = keptLayouts(mounted.levels, layouts, views)
  const sameLayouts = kept === mounted.levels.length && kept === layouts.length
  const content = pageContent(screen)
  const shown = Option.filter(mounted.page, (page) => sameLayouts && page.screenId === screen.screenId)
  return Option.match(shown, {
    onSome: (page) =>
      Plan.Keep({
        layouts,
        tell: Option.flatMap(content, (next) => Option.match(page.content, {
          onNone: () => Option.some(next),
          onSome: (was) => told(was, next),
        })),
      }),
    onNone: () =>
      Plan.Mount({
        layouts,
        kept,
        // A layout that changed took the frame with it.
        frame: frameOf(screen, Option.filter(mounted.frame, () => sameLayouts), views),
        draw: pageOf(screen, views, fallbacks),
        content,
      }),
  })
}
