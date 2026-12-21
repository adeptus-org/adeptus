import { Context, Effect, Layer, MutableRef, Option, SubscriptionRef } from "effect"

// What the catalog's floor remembers between one screen and the next: where each
// catalog was left, and what the screen being left hands the one that takes its place.
// The shop's level holds it, so it lasts while the shopper moves between its pages, is
// one shopper's on a server, and goes with the level.

export interface Camera {
  readonly x: number
  readonly y: number
  readonly zoom: number
  /** Drawn where it is instead of at the copy of the sheet nearest the lens: a keyboard
   * focus brings the live sheet's link into view, and the next move wraps again. */
  readonly unwrapped?: boolean
}

/** Where a catalog starts: its sheet at the lens's corner, at full size. */
export const home: Camera = { x: 0, y: 0, zoom: 1 }

export interface ArtPosition {
  left: number
  top: number
  width: number
  height: number
}

/** A catalog about to be opened from another: how the one being left looked, for the
 * one at `href` to start from. */
export interface Arriving {
  readonly href: string
  readonly colors: string
  readonly positions: Map<string, ArtPosition>
  readonly focus: string | undefined
}

/** The object picked on the floor, where it was on screen: a product's scene continues from it. */
export interface Picked {
  readonly slug: string
  readonly zoom: number
  readonly x: number
  readonly y: number
}

/** The product being closed, where its art was: the catalog it returns to continues from it. */
export interface Closing {
  readonly slug: string
  readonly zoom: number
  readonly art: ArtPosition
}

/** The cameras are drawn: every catalog on screen follows where its own is. The others are
 * written by the screen that goes, as its link is pressed, and read once by the one that
 * comes: cells read and written as the DOM's events happen. */
export class FloorMemory extends Context.Service<
  FloorMemory,
  {
    /** Where each catalog's camera is, by its address: the last forty moved. */
    readonly cameras: SubscriptionRef.SubscriptionRef<ReadonlyMap<string, Camera>>
    /** Moves the camera of the catalog at `href`, from where it is now. */
    readonly move: (href: string, change: (camera: Camera) => Camera) => Effect.Effect<void>
    readonly arriving: MutableRef.MutableRef<Option.Option<Arriving>>
    readonly picked: MutableRef.MutableRef<Option.Option<Picked>>
    readonly closing: MutableRef.MutableRef<Option.Option<Closing>>
  }
>()("supply/FloorMemory") {
  static readonly layer = Layer.effect(
    FloorMemory,
    Effect.map(SubscriptionRef.make<ReadonlyMap<string, Camera>>(new Map()), (cameras) => ({
      cameras,
      move: (href: string, change: (camera: Camera) => Camera) =>
        SubscriptionRef.update(cameras, (all) => {
          const next = new Map(all)
          const moved = change(all.get(href) ?? home)
          next.delete(href)
          next.set(href, moved)
          for (const oldest of next.keys()) {
            if (next.size <= 40) break
            next.delete(oldest)
          }
          return next
        }),
      arriving: MutableRef.make(Option.none<Arriving>()),
      picked: MutableRef.make(Option.none<Picked>()),
      closing: MutableRef.make(Option.none<Closing>()),
    })),
  )
}
