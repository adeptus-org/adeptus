import { Array as Arr, Boolean as Bool, Equal, Option } from "effect"
import type { ScreenId } from "../../Ids"
import { layoutsOf, Screen } from "./State"
import type { Found, LayoutScreen, Part, ReadyData, ResourceShown, ScreenData, Source } from "./State"

// The parts of a screen that hold data of their own (its page, its layouts), found and changed.

/** A layout stays mounted while its route and data key stay at the same depth. One
 * whose level holds services stays only for the same params and query too: the
 * router keeps that level's scope for them (`Branches`), so a view kept past a new
 * scope would hold services already released. */
type LayoutIdentity = Pick<LayoutScreen, "routeId" | "key" | "scoped" | "params" | "search">
export const sameLayout = (a: LayoutIdentity, b: LayoutIdentity) =>
  a.routeId === b.routeId && a.key === b.key && a.scoped === b.scoped &&
  (!a.scoped || (Equal.equals(a.params, b.params) && Equal.equals(a.search, b.search)))
export const sameLayouts = Arr.makeEquivalence(sameLayout)

/** The page of a screen that has its data. */
export const pageOf = (screen: ScreenData): Option.Option<ReadyData> => Option.liftPredicate(screen, Screen.guards.Ready)

/** The screens that have layouts: those whose layouts loaded (see `layoutsOf`). */
export const hasLayouts = Screen.isAnyOf(["Ready", "Failed"])

export const isScreen = (screenId: ScreenId) => (screen: ScreenData) => screen.screenId === screenId

/** The page on display, if it is still this one: this screen, drawn for this match. */
export const shownPage = (screen: ScreenData, found: Found, screenId: ScreenId): Option.Option<ReadyData> =>
  Option.filter(pageOf(screen), (page) => page.screenId === screenId && page.params === found.params)

/** The part of a screen a match draws: its page (of this screen's id) when one is
 * named, or else the layout of its params. None if the screen does not show it. */
export const partAt = (screen: ScreenData, found: Found, page: Option.Option<ScreenId>): Option.Option<Part> =>
  Option.match(page, {
    onSome: (screenId): Option.Option<Part> => shownPage(screen, found, screenId),
    onNone: () => Arr.findFirst(layoutsOf(screen), (layout) => layout.params === found.params),
  })

/** The screen with that part changed. None if the screen does not show it. */
export const withPart = (
  screen: ScreenData,
  found: Found,
  page: Option.Option<ScreenId>,
  change: <P extends Part>(part: P) => P,
): Option.Option<ScreenData> =>
  Option.match(page, {
    onSome: (screenId): Option.Option<ScreenData> => Option.map(shownPage(screen, found, screenId), change),
    onNone: () =>
      Option.map(
        Option.filter(Option.liftPredicate(screen, hasLayouts), (screen) => screen.layouts.some((layout) => layout.params === found.params)),
        (screen) => ({
          ...screen,
          layouts: screen.layouts.map((layout) => Bool.match(layout.params === found.params, { onTrue: () => change(layout), onFalse: () => layout })),
        }),
      ),
  })

/** A resource's state from what memory holds of it. */
export const shownAs = (held: Option.Option<{ readonly data: unknown }>): ResourceShown =>
  Option.match(held, {
    onNone: (): ResourceShown => ({ _tag: "Loading" }),
    onSome: (held): ResourceShown => ({ _tag: "Ready", value: held.data }),
  })

/** The reader and the store can deliver the same answer in either order. */
export const showsReady = (shown: ResourceShown | undefined, value: unknown) =>
  shown?._tag === "Ready" && Object.is(shown.value, value)

/** Whether memory holds something of a key that is not past its time. */
export const isFresh = (held: Option.Option<{ readonly stale: boolean }>) => Option.exists(held, (held) => !held.stale)

/** Whether data read from a source is loaded again behind what it draws. */
export const loadedAgain: { readonly [S in Source]: boolean } = {
  network: false,
  cache: false,
  "stale-cache": true,
  stored: true,
  persisted: true,
  placeholder: true,
}
