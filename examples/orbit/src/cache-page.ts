import { Page } from "@adeptus/core/web"
import { CacheLab } from "./cache/view"
import { cacheLab } from "./routes"
import { heading } from "./shell"

export const cacheView = Page.template(cacheLab, (_, ui) =>
  ui.el(
    "article",
    {},
    heading(
      ui,
      "HTTP cache lab",
      "Compare what the browser receives with the requests that reach the origin.",
    ),
    CacheLab(ui, {}),
  ),
)
