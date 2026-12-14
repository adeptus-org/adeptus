// A page's view in a module of its own, loaded beside the page's data. It names only
// what it reads of the page: the page's own type would refer back to this module.
import type { Page } from "../../src/web"

export const noteView = (
  page: { readonly data: { readonly title: string }; readonly params: { readonly id: string } },
  ui: Page.TemplateUI,
) => ui.el("h1", {}, page.data.title + " " + page.params.id)
