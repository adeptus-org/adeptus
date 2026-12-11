import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { PublicConfig } from "effect-router/web"
import { Profile } from "../domain/data"

/** Server-to-client public settings shipped inside the SSR payload. */
export class SupplyConfig extends PublicConfig.Service<SupplyConfig>()(
  "supply/Config",
  Schema.Struct({
    session: Schema.String,
    apiOrigin: Schema.String,
    network: Profile,
  }),
) {}

// What the shop's screens share besides its data: each a service of the shop's own
// level (its layout provides them), so a part of one screen changes what another shows
// without either knowing the other.

/** What the shopper chose before, kept by the browser. A server has none. */
export class Preferences extends Context.Service<
  Preferences,
  {
    readonly get: (name: string) => Option.Option<string>
    readonly set: (name: string, value: string) => Effect.Effect<void>
  }
>()("supply/Preferences") {
  /** Kept in a browser's storage, which may be disabled: then nothing is kept. */
  static readonly browser = (storage: () => Storage) =>
    Layer.succeed(Preferences, {
      get: (name) => Option.flatMap(Option.liftThrowable(() => storage().getItem(name))(), Option.fromNullishOr),
      set: (name, value) => Effect.ignore(Effect.try(() => storage().setItem(name, value))),
    })
  /** Nothing kept: a server's, which draws every shopper's first screen the same. */
  static readonly none = Layer.succeed(Preferences, { get: () => Option.none(), set: () => Effect.void })
}

export type Panel = "network" | "signup"

/** The panels the document holds outside the shop's screens (they stay when a screen
 * fails): the whole app's, so the menu and the error screen open them alike. */
export class Panels extends Context.Service<
  Panels,
  {
    readonly open: (panel: Panel) => Effect.Effect<void>
  }
>()("supply/Panels") {
  /** A server draws the buttons; nobody presses them there. */
  static readonly none = Layer.succeed(Panels, { open: () => Effect.void })
}

/** Whether the bag is open over the page. */
export class BagDrawer extends Context.Service<
  BagDrawer,
  {
    readonly open: SubscriptionRef.SubscriptionRef<boolean>
    readonly show: Effect.Effect<void>
    readonly hide: Effect.Effect<void>
  }
>()("supply/BagDrawer") {
  static readonly layer = Layer.effect(
    BagDrawer,
    Effect.map(SubscriptionRef.make(false), (open) => ({
      open,
      show: SubscriptionRef.set(open, true),
      hide: SubscriptionRef.set(open, false),
    })),
  )
}

/** Which image of a product its gallery shows. */
export interface GalleryImage {
  readonly slug: string
  readonly image: string
  /** A close view, which the floor behind the sheet frames closer too. */
  readonly detail: boolean
}

/** The image the product's gallery shows, which the floor behind its sheet shows too:
 * the scene's level's, so the sheet (a page) says it and the floor (its layout) follows. */
export class GalleryArtwork extends Context.Service<
  GalleryArtwork,
  {
    readonly shown: SubscriptionRef.SubscriptionRef<Option.Option<GalleryImage>>
    readonly show: (artwork: GalleryImage) => Effect.Effect<void>
  }
>()("supply/GalleryArtwork") {
  static readonly layer = Layer.effect(
    GalleryArtwork,
    Effect.map(SubscriptionRef.make(Option.none<GalleryImage>()), (shown) => ({
      shown,
      show: (artwork) => SubscriptionRef.set(shown, Option.some(artwork)),
    })),
  )
}

export type ThemeMode = "light" | "dark"
const themeOf = (kept: Option.Option<string>): ThemeMode =>
  Option.exists(kept, (mode) => mode === "dark") ? "dark" : "light"

/** The shop's light or dark theme, as the shopper left it. */
export class Theme extends Context.Service<
  Theme,
  {
    readonly mode: SubscriptionRef.SubscriptionRef<ThemeMode>
    readonly toggle: Effect.Effect<void>
  }
>()("supply/Theme") {
  static readonly layer = Layer.effect(
    Theme,
    Effect.gen(function* () {
      const preferences = yield* Preferences
      const mode = yield* SubscriptionRef.make(themeOf(preferences.get("supply-theme")))
      return {
        mode,
        toggle: Effect.flatMap(
          SubscriptionRef.updateAndGet(mode, (now): ThemeMode => (now === "dark" ? "light" : "dark")),
          (next) => preferences.set("supply-theme", next),
        ),
      }
    }),
  )
}

export type CatalogMode = "surface" | "rows"

/** How every catalog is laid out: the surface to explore, or rows. */
export class CatalogLayout extends Context.Service<
  CatalogLayout,
  {
    readonly mode: SubscriptionRef.SubscriptionRef<CatalogMode>
    readonly choose: (mode: CatalogMode) => Effect.Effect<void>
  }
>()("supply/CatalogLayout") {
  static readonly layer = Layer.effect(
    CatalogLayout,
    Effect.gen(function* () {
      const preferences = yield* Preferences
      const kept: CatalogMode = Option.exists(preferences.get("switchyard-mode"), (mode) => mode === "rows")
        ? "rows"
        : "surface"
      const mode = yield* SubscriptionRef.make(kept)
      return {
        mode,
        choose: (next) => Effect.andThen(SubscriptionRef.set(mode, next), preferences.set("switchyard-mode", next)),
      }
    }),
  )
}
