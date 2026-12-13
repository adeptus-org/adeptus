import type { Page } from "@adeptus/core/web"
import type { Atmosphere } from "../domain"

/**
 * Minimal geometric weather glyphs rendered as crisp CSS-styled vector marks
 * (no emojis, works identically in SSR and client hydration).
 */
export const weatherGlyph = (ui: Page.TemplateUI, atmosphere: Atmosphere, size: "sm" | "md" | "lg" = "md") =>
  ui.el("span", {
    class: `wx-glyph wx-glyph-${size} wx-glyph-${atmosphere}`,
    "aria-hidden": "true",
  })
