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
      "Laboratorio de caché",
      "Compara lo que recibe el navegador con las solicitudes que realmente llegan al origen.",
    ),
    CacheLab(ui, {}),
  ),
)
