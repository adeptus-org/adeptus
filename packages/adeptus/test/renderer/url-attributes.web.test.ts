// @vitest-environment happy-dom
// An address a template writes into an attribute the browser follows is written as an
// inert one when it would run script: in the server's HTML and in the browser's DOM.
import { Context, Effect, Option, Result } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { describe as describeTemplate, htmlOf, type TemplateElement, uiIn } from "../../src/renderer/template"
import { mountDescription } from "../../src/renderer/template/TemplateDom"
import { inertUrl, safeAttribute } from "../../src/renderer/Urls"

const ui = uiIn(Context.empty())
const described = (root: TemplateElement<unknown, unknown>) =>
  Result.getOrThrow(describeTemplate(root, { render: Option.none(), prefix: "", cache: Option.none() })).node

const page = (href: string) =>
  ui.el(
    "main",
    {},
    ui.el("a", { href }, "link"),
    ui.el("form", { action: href }, ui.el("button", { formaction: href }, "send")),
    ui.el("img", { src: href, alt: "" }),
    ui.svg("svg", {}, ui.svg("a", { "xlink:href": href }, ui.svg("text", {}, "svg link"))),
  )

const unsafe = [
  "javascript:alert(8)",
  "JavaScript:alert(8)",
  " \u0001javascript:alert(8)",
  "java\tscript:alert(8)",
  "jav\nascript:alert(8)",
  "vbscript:msgbox(1)",
  "data:text/html,<script>alert(1)</script>",
]

afterEach(() => {
  document.body.replaceChildren()
})

describe("addresses that would run script", () => {
  it.each(unsafe)("are inert in the server's HTML: %j", (href) => {
    const html = htmlOf(described(page(href)))
    expect(html).not.toMatch(/script:|data:text/i)
    expect(html.match(/about:blank#blocked/g)?.length).toBe(5)
  })

  it.each(unsafe)("are inert in the DOM, mounted and updated: %j", (href) => {
    const controller = new AbortController()
    const view = mountDescription(
      {
        document,
        signal: controller.signal,
        services: Context.empty(),
        run: (effect: Effect.Effect<unknown>) => {
          void Effect.runPromise(effect)
        },
      } as unknown as Parameters<typeof mountDescription>[0],
      Option.none(),
      described(page(href)),
    )
    const root = view.root as HTMLElement
    const written = () => [
      root.querySelector("a")?.getAttribute("href"),
      root.querySelector("form")?.getAttribute("action"),
      root.querySelector("button")?.getAttribute("formaction"),
      root.querySelector("img")?.getAttribute("src"),
      root.querySelector("svg a")?.getAttribute("xlink:href"),
    ]
    expect(written()).toEqual(Array(5).fill(inertUrl))
    view.update(described(page("/safe")), false)
    expect(written()).toEqual(Array(5).fill("/safe"))
    view.update(described(page(href)), false)
    expect(written()).toEqual(Array(5).fill(inertUrl))
    controller.abort()
  })
})

describe("addresses that run nothing", () => {
  it.each([
    "/path?q=javascript:1",
    "https://example.com/",
    "#top",
    "mailto:a@b.c",
    "tel:+1",
    "relative/javascript:x",
    "",
  ])("are written as they are: %j", (href) => {
    expect(safeAttribute("a", "href", href)).toBe(href)
  })

  it("keeps media data on the elements that show it, and attributes that are no address", () => {
    expect(safeAttribute("img", "src", "data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA")
    expect(safeAttribute("img", "src", "data:image/svg+xml,<svg/>")).toBe("data:image/svg+xml,<svg/>")
    expect(safeAttribute("object", "data", "data:image/svg+xml,<svg/>")).toBe(inertUrl)
    expect(safeAttribute("a", "title", "javascript:alert(1)")).toBe("javascript:alert(1)")
    expect(safeAttribute("a", "HREF", "javascript:alert(1)")).toBe(inertUrl)
  })
})
