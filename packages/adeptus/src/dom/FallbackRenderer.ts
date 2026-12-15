import { Effect, Match, Option } from "effect"
import type { ErrorViewProps, ViewRendererShape, ViewTools } from "./DomView"
import type { NotFoundProps } from "./defaults"
import { escapeAttribute, escapeText } from "../renderer/Html"
import { isElement } from "../renderer/Nodes"
import { rootAttributes } from "../renderer/Markers"
import { rendererViews, type ServerViewTarget } from "../renderer/view/ViewRenderer"

/** The host's three built-in notices. A renderer installed by an application
 * only has to understand the views that application supplies. */
interface Notice {
  readonly title: string
  readonly role?: "alert" | "status"
  readonly message?: string
  readonly retry?: Option.Option<() => void>
}

const notices = rendererViews<Notice>("adeptus/defaults")

/** The router's not-found screen: a "Page not found" notice for an address no route has.
 *
 * @since 0.1.0
 * @category Views
 */
export const notFound = notices.view<NotFoundProps>(() => ({
  title: "Page not found",
  message: "No route matches this address.",
}))
// The router's own errors say what went wrong in words it wrote. A loader's error
// can carry what only the server should see (a URL with its key, a query), so the
// router's screen never shows its message: an app that wants to say why gives its
// own `error` view, which gets the typed error.
const failureMessage = /*#__PURE__*/ Match.type<ErrorViewProps<unknown>["error"]>().pipe(
  /*#__PURE__*/ Match.tag("LoadFailed", () => "Something went wrong. Try again in a moment."),
  /*#__PURE__*/ Match.orElse((error) => error.message),
)
/** The router's error screen: an alert that the page could not be opened, with a retry
 * when the router offers one.
 *
 * A loader's typed error (`LoadFailed`) is described generically; the router's own
 * errors show their message.
 *
 * @since 0.1.0
 * @category Views
 */
export const errorView = notices.view<ErrorViewProps<unknown>>(({ error, retry }) => ({
  title: "This page could not be opened",
  role: "alert",
  message: failureMessage(error),
  retry,
}))
/** The router's loading screen: a busy "Loading…" status.
 *
 * @since 0.1.0
 * @category Views
 */
export const loadingView = notices.view<ViewTools>(() => ({ title: "Loading…", role: "status" }))

type Attributes = Readonly<Record<string, string>>
const attributes = (notice: Notice): Attributes => ({
  class: "router-screen",
  ...(notice.role ? { role: notice.role } : {}),
  ...(notice.role === "status" ? { "aria-busy": "true" } : {}),
})

interface Line {
  readonly tag: "h1" | "p" | "button"
  readonly attrs: Attributes
  readonly text: string
  readonly click?: () => void
}
const lines = (notice: Notice) => {
  const body: Array<Line> = [{ tag: "h1", attrs: { tabindex: "-1", "data-router-focus": "" }, text: notice.title }]
  if (notice.message) body.push({ tag: "p", attrs: {}, text: notice.message })
  const click = notice.retry ?? Option.none()
  if (Option.isSome(click)) {
    body.push({ tag: "button", attrs: { type: "button" }, text: "Try again", click: click.value })
  }
  return body
}

const write = (notice: Notice, target: ServerViewTarget) => {
  const attrs = (values: Attributes) =>
    Object.entries(values)
      .map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`)
      .join("")
  const body = lines(notice)
    .map(({ tag, attrs: values, text }) => `<${tag}${attrs(values)}>${escapeText(text)}</${tag}>`)
    .join("")
  return {
    html: `<section${attrs({ ...attributes(notice), ...rootAttributes(target) })}>${body}</section>`,
    regions: [],
  }
}

const mount = (notice: Notice, { document, signal }: ViewTools, adopt: Option.Option<Element>) => {
  const root = Option.getOrElse(
    Option.filter(adopt, (root) => root.localName === "section"),
    () => document.createElement("section"),
  )
  for (const name of ["role", "aria-busy"]) root.removeAttribute(name)
  for (const [key, value] of Object.entries(attributes(notice))) root.setAttribute(key, value)
  let index = 0
  for (const { tag, attrs, text, click } of lines(notice)) {
    const prior = root.childNodes[index++]
    const node = isElement(prior) && prior.localName === tag ? prior : document.createElement(tag)
    if (node !== prior) {
      if (prior) root.replaceChild(node, prior)
      else root.appendChild(node)
    }
    if (node.textContent !== text) node.textContent = text
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    if (click) node.addEventListener("click", click, { signal })
  }
  while (root.childNodes.length > index) root.lastChild?.remove()
  return root
}

/** Select by membership, never by the renderer's public family name. */
export const withDefaults = (renderer: ViewRendererShape): ViewRendererShape => ({
  mount: (view, props, adopt) =>
    Option.match(notices.get(view, props), {
      onNone: () => renderer.mount(view, props, adopt),
      onSome: (notice) => mount(notice, props, adopt),
    }),
  render: (view, input, target) =>
    Option.match(notices.get(view, input), {
      onNone: () => renderer.render(view, input, target),
      onSome: (notice) => Effect.succeedSome(write(notice, target)),
    }),
})
