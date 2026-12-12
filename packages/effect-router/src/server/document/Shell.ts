import { Array as Arr, Boolean as Bool, Context, Effect, Layer, Match, Option, Result, Schema } from "effect"
import { applyHtmlAttributes, isSafeAttrName, renderHeadTags, renderTitle } from "../../screen/page/Head"
import type { RenderId } from "../../renderer/Markers"
import type { DocumentHead } from "../../screen/page/Head"
import { LATE_QUEUE, PAYLOAD_ID, lateQueueScript, patchQueueScript } from "../../screen/Transport"

/**
 * The document a server's render goes in: the app's HTML, as its build left it, with
 * the router's view, payload and late entries put in their places. Given as a Layer,
 * once, where the server is put together: a shell marked wrongly fails there, as an
 * `InvalidShell`, never at a request.
 *
 * Two kinds: `DocumentShell.layer(template)`, HTML with the two insertion marks, where
 * the view renderer writes the views as HTML; and `DocumentShell.layerDom(...)`, a
 * document parsed on the server, where imperative views draw with a DOM of their own.
 */

const VIEW = "<!--router-view-->"
const TAIL = "<!--router-tail-->"
const HEAD = "<!--router-head-->"
// Use this marker in the trusted app template, including Vite's html.cspNonce.
const NONCE = "__ROUTER_NONCE__"

/** The document's HTML as a response sends it: up to the end of its body, and the rest. */
export const DocumentParts = Schema.Struct({
  /** The document up to the end of its body: the view, the payload, the queue. */
  first: Schema.String,
  /** The end of the body, and of the document. */
  last: Schema.String,
})
export type DocumentParts = typeof DocumentParts.Type

/** What the page needs before its first late entry: nothing, the queue that takes the
 * entries, or that queue and the patches of streamed regions too. */
export const Tail = Schema.Literals(["None", "Queue", "QueueAndPatches"])
export type Tail = typeof Tail.Type

/** A shell whose marks are not one `<!--router-view-->` followed by one `<!--router-tail-->`. */
export class InvalidShell extends Schema.TaggedError<InvalidShell>()("InvalidShell", {
  reason: Schema.Literals(["MissingView", "MissingTail", "Repeated", "TailBeforeView"]),
}) {
  override get message() {
    return `The SSR shell needs one ${VIEW} followed by one ${TAIL} (${this.reason})`
  }
}

/** A marked shell, cut at its marks. */
export const Marked = Schema.TaggedStruct("Marked", {
  /** Up to the view's mark. */
  before: Schema.String,
  /** From the view's mark to the tail's. */
  between: Schema.String,
  /** After the tail's mark. */
  last: Schema.String,
})
export type Marked = typeof Marked.Type

/** A document a server parses, for imperative views: what an adapter (happy-dom,
 * linkedom) gives for the template's HTML. */
export interface ServerDom {
  readonly document: Document
}

/** A shell parsed for each request, for views that draw with a DOM. */
export interface Parsed {
  readonly _tag: "Parsed"
  /** The template's HTML, parsed anew: each request draws in a document of its own. */
  readonly parse: Effect.Effect<ServerDom>
  /** The element the screen is drawn in, by selector. */
  readonly root: string
}

export type Shell = Marked | Parsed

/** Fill only the app's template, before the renderer inserts route HTML or streamed data. */
export const withNonce = (shell: Shell, nonce: string): Shell => Match.valueTags(shell, {
  Marked: ({ before, between, last }) => ({
    _tag: "Marked" as const,
    before: before.replaceAll(NONCE, nonce),
    between: between.replaceAll(NONCE, nonce),
    last: last.replaceAll(NONCE, nonce),
  }),
  Parsed: (parsed) => ({
    ...parsed,
    parse: Effect.map(parsed.parse, (dom) => {
      for (const element of dom.document.querySelectorAll(`[nonce="${NONCE}"]`)) element.setAttribute("nonce", nonce)
      return dom
    }),
  }),
})

/** Nonces have already been validated as CSP base64 values at the request boundary. */
export const nonceAttribute = (nonce: string | undefined) => nonce === undefined ? "" : ` nonce="${nonce}"`

/** Where a server's render writes the documents it sends. */
export class DocumentShell extends Context.Service<DocumentShell, Shell>()("effect-router/server/DocumentShell") {
  /** The app's HTML with `<!--router-view-->` inside the outlet's element and
   * `<!--router-tail-->` before the end of the body. */
  static readonly layer = (template: string): Layer.Layer<DocumentShell, InvalidShell> =>
    Layer.effect(DocumentShell, Effect.fromResult(marked(template)))

  /** The app's HTML parsed for each request by `parse`, where imperative views draw.
   * `root` is the outlet's element, `#view` unless said. */
  static readonly layerDom = (options: {
    readonly template: string
    readonly parse: (html: string) => ServerDom | Promise<ServerDom>
    readonly root?: string
  }): Layer.Layer<DocumentShell> =>
    Layer.succeed(DocumentShell, {
      _tag: "Parsed",
      parse: Effect.promise(async () => options.parse(options.template)),
      root: options.root ?? "#view",
    })
}

/** Where a mark is: its first place, and whether it is there once. */
const placeOf = (template: string, mark: string) => ({
  at: Option.liftPredicate(template.indexOf(mark), (index) => index >= 0),
  once: template.indexOf(mark) === template.lastIndexOf(mark),
})

/** A template cut at its marks, or why it cannot be. */
export const marked = (template: string): Result.Result<Marked, InvalidShell> => {
  const view = placeOf(template, VIEW)
  const tail = placeOf(template, TAIL)
  return Result.flatMap(
    Result.fromOption(Option.all({ view: view.at, tail: tail.at }), () =>
      new InvalidShell({ reason: Option.match(view.at, { onNone: () => "MissingView", onSome: () => "MissingTail" }) })),
    (at) =>
      Arr.match(
        Arr.getSomes([
          Option.liftPredicate("Repeated" as const, () => !view.once || !tail.once),
          Option.liftPredicate("TailBeforeView" as const, () => at.tail < at.view),
        ]),
        {
          onEmpty: () =>
            Result.succeed(Marked.make({
              before: template.slice(0, at.view),
              between: template.slice(at.view + VIEW.length, at.tail),
              last: template.slice(at.tail + TAIL.length),
            })),
          onNonEmpty: ([reason]) => Result.fail(new InvalidShell({ reason })),
        },
      ),
  )
}

/** The scripts the page needs before its late entries. */
const tailScripts: Record<Tail, string> = {
  None: "",
  Queue: lateQueueScript,
  QueueAndPatches: `${lateQueueScript};${patchQueueScript}`,
}

const TITLE_TAG = /<title\b[^>]*>[\s\S]*?<\/title>/i

/** Applies declared `DocumentHead` (html attributes, `<title>`, `<meta>`, `<link>`) into `shell.before`. */
const withHead = (before: string, head: DocumentHead | undefined, render: RenderId | undefined): string => {
  if (head === undefined) return before.includes(HEAD) ? before.replace(HEAD, "") : before
  let out = head.htmlAttributes !== undefined ? applyHtmlAttributes(before, head.htmlAttributes) : before
  let titleTag = ""
  if (head.title !== undefined) {
    const rendered = renderTitle(head.title)
    if (TITLE_TAG.test(out)) out = out.replace(TITLE_TAG, () => rendered)
    else titleTag = rendered
  }
  const tags = titleTag + renderHeadTags(head, render)
  if (out.includes(HEAD)) return out.replace(HEAD, () => tags)
  if (tags !== "" && /<\/head>/i.test(out)) return out.replace(/<\/head>/i, (close) => `${tags}${close}`)
  return out
}

/** A marked shell with the view written in, and the payload and the queue at the end of its body. */
export const write = (
  shell: Marked,
  body: { readonly html: string; readonly payload: string; readonly tail: Tail; readonly render?: RenderId; readonly head?: DocumentHead | undefined },
  nonce?: string,
): DocumentParts => {
  const attr = nonceAttribute(nonce)
  const code = tailScripts[body.tail]
  return {
    // Install the queue before the parser exposes the payload to hydration. Its
    // next element is this render's payload, even if the app renames the id.
    first: withHead(shell.before, body.head, body.render) + body.html + shell.between + (code && `<script${attr}>${code}</script>`) +
      `<script type="application/json" id="${PAYLOAD_ID}"${attr}>${body.payload}</script>`,
    last: shell.last,
  }
}

/** The tail a first screen needs: the queue if anything follows it, and the patches if
 * a streamed region of it is drawn. */
export const tailOf = (pending: boolean, patches: boolean): Tail =>
  Match.value({ pending, patches }).pipe(
    Match.when({ pending: false }, () => "None" as const),
    Match.when({ patches: true }, () => "QueueAndPatches" as const),
    Match.orElse(() => "Queue" as const),
  )

/** A parsed document, its view drawn in already: the payload and the queue added, and
 * cut at the end of its body. */
export const writeParsed = (dom: ServerDom, payload: string, pending: boolean, nonce?: string, head?: DocumentHead, render?: RenderId): DocumentParts => {
  if (head !== undefined) {
    if (head.title !== undefined) dom.document.title = head.title
    if (head.htmlAttributes !== undefined) {
      for (const [name, value] of Object.entries(head.htmlAttributes)) {
        if (!isSafeAttrName(name)) continue
        if (value === true) dom.document.documentElement.setAttribute(name, "")
        else if (typeof value === "string") dom.document.documentElement.setAttribute(name, value)
        else dom.document.documentElement.removeAttribute(name)
      }
    }
    const target = dom.document.head
    if (target) {
      const append = (kind: "meta" | "link", attrs: Readonly<Record<string, string>>) => {
        const el = dom.document.createElement(kind)
        for (const [name, value] of Object.entries(attrs)) {
          if (isSafeAttrName(name)) el.setAttribute(name, value)
        }
        el.setAttribute("data-router-head", render ?? "")
        target.append(el)
      }
      for (const meta of head.meta ?? []) append("meta", meta)
      for (const link of head.links ?? []) append("link", link)
    }
  }
  Bool.match(pending, {
    onTrue: () => {
      const queue = dom.document.createElement("script")
      if (nonce !== undefined) queue.setAttribute("nonce", nonce)
      queue.textContent = lateQueueScript
      dom.document.body.prepend(queue)
    },
    onFalse: () => undefined,
  })
  const script = dom.document.createElement("script")
  if (nonce !== undefined) script.setAttribute("nonce", nonce)
  script.type = "application/json"
  script.id = PAYLOAD_ID
  script.textContent = payload
  dom.document.body.append(script)
  const whole = `<!doctype html>\n${dom.document.documentElement.outerHTML}`
  const end = whole.lastIndexOf("</body>")
  return { first: whole.slice(0, end), last: whole.slice(end) }
}

/** The end of a streamed document: the queue told it is over. */
export const endOfStream = (parts: DocumentParts, nonce?: string): string =>
  `<script${nonceAttribute(nonce)}>self.${LATE_QUEUE}.end()</script>${parts.last}`
