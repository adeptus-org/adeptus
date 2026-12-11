import { Boolean as Bool, Match, Option, Predicate } from "effect"

const formatTimestamp = (ms: number): string | undefined => {
  if (ms < 1_000_000_000_000 || ms > 9_999_999_999_999) return undefined
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 })
}

const isTimestampKey = (key: string | undefined): boolean =>
  key === "at" || key === "startedAt" || key === "lastSeen" || key === "receivedAt"

const el = <K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const parseJson = Option.liftThrowable((raw: string): unknown => JSON.parse(raw))

/** Parses `query:<name>:<json-args>` cache keys so embedded JSON renders as a clean tree instead of escaped quotes. */
const parseQueryKey = (value: string): Option.Option<{ readonly name: string; readonly args: unknown }> => {
  if (!value.startsWith("query:")) return Option.none()
  const rest = value.slice("query:".length)
  const sep = rest.indexOf(":")
  if (sep <= 0) return Option.none()
  const name = rest.slice(0, sep)
  const rawArgs = rest.slice(sep + 1)
  return Option.map(parseJson(rawArgs), (args) => ({ name, args }))
}

const renderString = (document: Document, value: string, depth: number): HTMLElement =>
  Option.match(parseQueryKey(value), {
    onSome: ({ name, args }) => {
      const wrap = el(document, "span", "jv-qwrap")
      wrap.append(
        el(document, "span", "jv-qbadge", "query"),
        el(document, "span", "jv-qname", name),
        el(document, "span", "jv-punct", " "),
        renderNode(document, args, depth + 1),
      )
      return wrap
    },
    onNone: () =>
      Bool.match(value.startsWith("tag:"), {
        onTrue: () => {
          const wrap = el(document, "span", "jv-qwrap")
          wrap.append(
            el(document, "span", "jv-tbadge", "tag"),
            el(document, "span", "jv-str", value.slice("tag:".length)),
          )
          return wrap
        },
        onFalse: () => el(document, "span", "jv-str", JSON.stringify(value)),
      }),
  })

const renderPrimitive = (document: Document, value: unknown, depth: number, keyName?: string): HTMLElement =>
  Match.value(value).pipe(
    Match.when(Predicate.isNull, () => el(document, "span", "jv-null", "null")),
    Match.when(Predicate.isUndefined, () => el(document, "span", "jv-null", "undefined")),
    Match.when(Predicate.isBoolean, (b) => el(document, "span", "jv-bool", String(b))),
    Match.when(Predicate.isNumber, (n) => {
      const wrap = el(document, "span")
      wrap.append(el(document, "span", "jv-num", String(n)))
      if (isTimestampKey(keyName)) {
        const readable = formatTimestamp(n)
        if (readable !== undefined) wrap.append(el(document, "span", "jv-hint", ` // ${readable}`))
      }
      return wrap
    }),
    Match.when(Predicate.isString, (s) => renderString(document, s, depth)),
    Match.orElse((other) => el(document, "span", "jv-null", String(other))),
  )

const renderNode = (
  document: Document,
  value: unknown,
  depth: number,
  keyName?: string,
): HTMLElement => {
  if (Array.isArray(value)) {
    if (value.length === 0) return el(document, "span", "jv-punct", "[]")
    const details = el(document, "details", "jv-branch")
    details.open = depth < 2 && value.length <= 12
    const summary = el(document, "summary", "jv-summary")
    summary.append(
      el(document, "span", "jv-punct", "["),
      el(document, "span", "jv-meta", `${value.length} item${value.length === 1 ? "" : "s"}`),
      el(document, "span", "jv-punct", "]"),
    )
    const children = el(document, "div", "jv-children")
    value.forEach((item, index) => {
      const row = el(document, "div", "jv-row")
      row.append(
        el(document, "span", "jv-idx", String(index)),
        el(document, "span", "jv-punct", ": "),
        renderNode(document, item, depth + 1),
      )
      children.append(row)
    })
    details.append(summary, children)
    return details
  }

  if (Predicate.isObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    if (entries.length === 0) return el(document, "span", "jv-punct", "{}")
    const details = el(document, "details", "jv-branch")
    details.open = depth < 2
    const summary = el(document, "summary", "jv-summary")
    summary.append(
      el(document, "span", "jv-punct", "{"),
      el(document, "span", "jv-meta", `${entries.length} key${entries.length === 1 ? "" : "s"}`),
      el(document, "span", "jv-punct", "}"),
    )
    const children = el(document, "div", "jv-children")
    for (const [k, v] of entries) {
      const row = el(document, "div", "jv-row")
      const isComplex = Array.isArray(v) || Predicate.isObject(v)
      row.classList.toggle("complex", isComplex)
      const kSpan = el(document, "span", "jv-key", k)
      kSpan.title = `Click to copy "${k}"`
      kSpan.addEventListener("click", (e) => {
        e.stopPropagation()
        void document.defaultView?.navigator.clipboard?.writeText(typeof v === "string" ? v : JSON.stringify(v, null, 2)).catch(() => undefined)
      })
      row.append(kSpan, el(document, "span", "jv-punct", ": "), renderNode(document, v, depth + 1, k))
      children.append(row)
    }
    details.append(summary, children)
    return details
  }

  return renderPrimitive(document, value, depth, keyName)
}

/**
 * Interactive, syntax-highlighted JSON viewer with collapsible objects/arrays,
 * human-readable timestamp annotations, click-to-copy keys, Tree/Raw toggle, and Copy button.
 */
export const renderJson = (
  document: Document,
  value: unknown,
  label = "JSON",
): HTMLElement => {
  const box = el(document, "div", "jv-box")
  box.addEventListener("click", (e) => e.stopPropagation())

  const bar = el(document, "div", "jv-bar")
  const title = el(document, "span", "jv-title", label)
  let rawMode = false

  const toggleBtn = el(document, "button", "jv-btn", "Raw")
  const copyBtn = el(document, "button", "jv-btn", "Copy")
  const content = el(document, "div", "jv-body")

  const paint = () => {
    content.replaceChildren()
    if (rawMode) {
      content.append(el(document, "pre", "jv-raw", JSON.stringify(value, null, 2)))
      toggleBtn.textContent = "Tree"
    } else {
      content.append(renderNode(document, value, 0))
      toggleBtn.textContent = "Raw"
    }
  }

  toggleBtn.addEventListener("click", () => {
    rawMode = !rawMode
    paint()
  })

  copyBtn.addEventListener("click", () => {
    const text = JSON.stringify(value, null, 2)
    void document.defaultView?.navigator.clipboard?.writeText(text).catch(() => undefined)
    copyBtn.textContent = "✓ Copied"
    copyBtn.classList.add("copied")
    document.defaultView?.setTimeout(() => {
      copyBtn.textContent = "Copy"
      copyBtn.classList.remove("copied")
    }, 1400)
  })

  bar.append(title, toggleBtn, copyBtn)
  box.append(bar, content)
  paint()
  return box
}
