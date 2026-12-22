import { Context, Effect, Layer, Option, SubscriptionRef } from "effect"

type Theme = "light" | "dark"

const storageKey = "adeptus-docs-theme"

/** The saved theme, which the inline script in index.html applied before the first
 * paint. Storage is optional: a browser that refuses it keeps the light theme. */
const savedTheme = Effect.try(() => localStorage.getItem(storageKey)).pipe(
  Effect.map((saved) => (saved === "dark" ? Option.some<Theme>("dark") : Option.none<Theme>())),
  Effect.orElseSucceed(() => Option.none<Theme>()),
)

/** What the document says of the reader's browser on `<html>`: the theme they chose,
 * that scripts run (`data-enhanced` shows the controls that need them), and whether
 * the keyboard shortcuts read ⌘ or Ctrl. Every page's `head` draws them. */
export class Preferences extends Context.Service<
  Preferences,
  {
    /** None until the reader toggles it in this tab: the saved one is already applied. */
    readonly theme: SubscriptionRef.SubscriptionRef<Option.Option<Theme>>
    readonly toggleTheme: Effect.Effect<void>
    readonly browser: boolean
    readonly apple: boolean
  }
>()("docs/Preferences") {
  static readonly layer = Layer.effect(
    Preferences,
    Effect.gen(function* () {
      const browser = typeof document !== "undefined"
      const saved = browser ? yield* savedTheme : Option.none<Theme>()
      const theme = yield* SubscriptionRef.make(saved)
      const toggleTheme = SubscriptionRef.get(theme).pipe(
        Effect.map((current): Theme => (Option.contains(current, "dark") ? "light" : "dark")),
        Effect.tap((next) => SubscriptionRef.set(theme, Option.some(next))),
        Effect.flatMap((next) => Effect.try(() => localStorage.setItem(storageKey, next))),
        // Storage is optional: the theme still changes for this visit.
        Effect.ignore,
      )
      return Preferences.of({
        theme,
        toggleTheme,
        browser,
        apple: browser && /Mac|iPhone|iPad/.test(navigator.platform),
      })
    }),
  )
}

/** The `<html>` attributes of every page, from the reader's preferences. */
export const documentAttributes = (preferences: Preferences["Service"], theme: Option.Option<Theme>) => ({
  "data-theme": Option.getOrUndefined(theme),
  "data-enhanced": preferences.browser,
  "data-apple-keyboard": preferences.apple,
})

/** The head of a page, with the document's attributes added: what each page's head
 * spreads its own title and tags into. */
export const documentHead = {
  uses: { preferences: Preferences },
  follows: ({ preferences }: { readonly preferences: Preferences["Service"] }) => ({ theme: preferences.theme }),
}
