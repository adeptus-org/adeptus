import { Context, Effect, Layer, MutableRef, Option } from "effect"

// What the catalog's floor remembers between one screen and the next: where each
// catalog was left, and what the screen being left hands the one that takes its place.
// The shop's level holds it, so it lasts while the shopper moves between its pages, is
// one shopper's on a server, and goes with the level.

export interface Camera {
  x: number
  y: number
  zoom: number
}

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
  readonly camera: Camera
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

/** Each is written by the screen that goes, as its link is pressed, and read once by
 * the one that comes: cells read and written as the DOM's events happen. */
export class FloorMemory extends Context.Service<
  FloorMemory,
  {
    /** Where each catalog's camera was left, by its address: the last forty. */
    readonly cameras: Map<string, Camera>
    readonly arriving: MutableRef.MutableRef<Option.Option<Arriving>>
    readonly picked: MutableRef.MutableRef<Option.Option<Picked>>
    readonly closing: MutableRef.MutableRef<Option.Option<Closing>>
  }
>()("supply/FloorMemory") {
  static readonly layer = Layer.effect(
    FloorMemory,
    Effect.sync(() => ({
      cameras: new Map<string, Camera>(),
      arriving: MutableRef.make(Option.none<Arriving>()),
      picked: MutableRef.make(Option.none<Picked>()),
      closing: MutableRef.make(Option.none<Closing>()),
    })),
  )
}
