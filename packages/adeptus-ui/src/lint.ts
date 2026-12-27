// Lint rules for application views: a control is drawn with its @adeptus/ui part, and the
// DOM is described by the view, never built, queried or wired by hand. Vite+ and Oxlint load
// this module by name from `lint.jsPlugins`, so it imports types only and runs without them.
import type { CreateRule, ESTree, Plugin } from "vite-plus/lint/plugins"

const literal = (node: ESTree.Node | null | undefined) =>
  node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined

const nameOf = (node: ESTree.Node) =>
  node.type === "Identifier" ? node.name : node.type === "Literal" ? String(node.value) : undefined

/** The @adeptus/ui control for each `<input type>`; any other type is an `Input`. */
const inputs = new Map([
  ["checkbox", "Checkbox from @adeptus/ui/checkbox"],
  ["radio", "Radio from @adeptus/ui/radio"],
  ["range", "Slider from @adeptus/ui/slider"],
  ["number", "NumberInput from @adeptus/ui/number-input"],
  ["password", "PasswordInput from @adeptus/ui/password-input"],
  ["file", "FileInput from @adeptus/ui/file-input"],
  ["date", "DateInput from @adeptus/ui/date-input"],
  ["time", "TimeInput from @adeptus/ui/time-input"],
  ["color", "ColorPicker from @adeptus/ui/color-picker"],
  ["submit", "Button from @adeptus/ui/button"],
  ["button", "Button from @adeptus/ui/button"],
  ["reset", "Button from @adeptus/ui/button"],
])

const controls = new Map([
  ["button", "Button from @adeptus/ui/button"],
  ["select", "Select from @adeptus/ui/select"],
  ["textarea", "Textarea from @adeptus/ui/input"],
  ["dialog", "Dialog from @adeptus/ui/dialog"],
  ["details", "Collapsible from @adeptus/ui/collapsible"],
  ["progress", "Progress from @adeptus/ui/progress"],
  ["meter", "Meter from @adeptus/ui/meter"],
])

/** The literal `type` of an input's attributes, or undefined when it is missing or computed. */
const inputType = (attrs: ESTree.Node | undefined) => {
  if (attrs?.type !== "ObjectExpression") return undefined
  const type = attrs.properties.find(
    (property) => property.type === "Property" && !property.computed && nameOf(property.key) === "type",
  )
  return type?.type === "Property" ? literal(type.value) : undefined
}

const isEl = (callee: ESTree.Node) =>
  (callee.type === "Identifier" && callee.name === "el") ||
  (callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "el")

/** How an application allows what a rule refuses, at the end of every message. */
const exception = (rule: string) =>
  ` If this file cannot follow the rule, turn "adeptus-dom/${rule}" off for it in lint.overrides.`

const noRawControl: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow drawing a native control that @adeptus/ui covers." },
    messages: {
      raw:
        'Draw this control with {{control}}, not el("{{tag}}"). @adeptus/ui owns its behavior.' +
        exception("no-raw-control"),
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isEl(node.callee)) return
        const tag = literal(node.arguments[0])
        if (tag === "input") {
          const type = inputType(node.arguments[1])
          if (type === "hidden") return
          const control = inputs.get(type ?? "") ?? "Input from @adeptus/ui/input"
          context.report({ node, messageId: "raw", data: { control, tag } })
          return
        }
        const control = controls.get(tag ?? "")
        if (tag !== undefined && control !== undefined)
          context.report({ node, messageId: "raw", data: { control, tag } })
      },
    }
  },
}

/** Calls that create, find, move or rewrite elements. `append` and `remove` are left out:
 * FormData, URLSearchParams, Headers and Map share those names. */
const mutations = new Set([
  "createElement",
  "createElementNS",
  "createTextNode",
  "createDocumentFragment",
  "querySelector",
  "querySelectorAll",
  "getElementById",
  "getElementsByClassName",
  "getElementsByTagName",
  "getElementsByName",
  "appendChild",
  "insertBefore",
  "insertAdjacentElement",
  "insertAdjacentHTML",
  "insertAdjacentText",
  "replaceChildren",
  "replaceChild",
  "replaceWith",
  "removeChild",
  "setAttribute",
  "setAttributeNS",
  "removeAttribute",
  "toggleAttribute",
])

/** Properties whose assignment rewrites an element the view draws. */
const written = new Set(["innerHTML", "outerHTML", "textContent", "innerText", "className"])

/** Events a view hears through `on`, or a control through its callbacks. */
const viewEvents =
  /^(pointer|mouse|touch|key|drag|focus)|^(click|dblclick|auxclick|contextmenu|input|change|submit|reset|wheel|scroll|scrollend|drop|toggle|beforetoggle|close|cancel|select|copy|cut|paste|hashchange|popstate)$/

const property = (node: ESTree.Node) =>
  node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
    ? node.property.name
    : undefined

/** What no view draws, so `on` cannot hear it: by its own name, or as a property of an element or of these. */
const outside = new Set(["window", "document", "globalThis", "ownerDocument", "defaultView", "visualViewport"])
const ofElement = new Set(["ownerDocument", "defaultView"])

/** The browser holds back scrolling for a listener of these that is not passive, as those of `on` are not. */
const holdsScroll = /^(wheel|touchstart|touchmove)$/

/** An expression without what only its types say. */
const untyped = (node: ESTree.Node): ESTree.Node =>
  node.type === "TSNonNullExpression" || node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression"
    ? untyped(node.expression)
    : node

const isOutside = (typed: ESTree.Node): boolean => {
  const node = untyped(typed)
  if (node.type === "Identifier") return outside.has(node.name)
  const name = property(node)
  if (name === undefined || node.type !== "MemberExpression") return false
  return ofElement.has(name) || (outside.has(name) && isOutside(node.object))
}

/** The value of an option written out in a listener's options. A spread or a computed name after
 * it may set it again, so it says nothing then. */
const optionOf = (typed: ESTree.Node | undefined, name: string) => {
  const options = typed && untyped(typed)
  if (options?.type !== "ObjectExpression") return undefined
  const last = options.properties.findLast(
    (option) => option.type !== "Property" || option.computed || nameOf(option.key) === name,
  )
  return last?.type === "Property" && !last.computed ? untyped(last.value) : undefined
}

/** Whether the options carry a signal: one written as `undefined` or `null` ends nothing. */
const hasSignal = (options: ESTree.Node | undefined) => {
  const value = optionOf(options, "signal")
  if (value === undefined) return false
  return !(value.type === "Identifier" && value.name === "undefined") && value.type !== "Literal"
}

const isOn = (options: ESTree.Node | undefined, name: string) => {
  const value = optionOf(options, name)
  return value?.type === "Literal" && value.value === true
}

const noImperativeDom: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow building, querying, rewriting or wiring the DOM by hand in an application." },
    messages: {
      call:
        "`{{name}}` drives the DOM by hand. Describe the element in the view with ui.el or an @adeptus/ui part." +
        exception("no-imperative-dom"),
      write:
        "Writing `{{name}}` rewrites an element the view draws. Draw the value from state instead." +
        exception("no-imperative-dom"),
      classList:
        "Toggling classes by hand fights the view. Derive `class` from state in ui.el." +
        exception("no-imperative-dom"),
      style:
        "Setting styles by hand fights the view. Derive `style` or a data attribute from state." +
        exception("no-imperative-dom"),
      listen:
        'Hear "{{event}}" through `on` in ui.el or the @adeptus/ui control\'s callbacks, not addEventListener.' +
        exception("no-imperative-dom"),
      lasting:
        'This "{{event}}" listener outlives its element. Add it in a Page.ref and pass that ref\'s `signal`: { signal }.' +
        exception("no-imperative-dom"),
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = property(node.callee)
        if (name === undefined || node.callee.type !== "MemberExpression") return
        if (mutations.has(name)) {
          context.report({ node, messageId: "call", data: { name } })
          return
        }
        const owner = node.callee.object
        if (property(owner) === "classList") {
          context.report({ node, messageId: "classList" })
          return
        }
        if (property(owner) === "style") {
          context.report({ node, messageId: "style" })
          return
        }
        const event = literal(node.arguments[0])
        if (name !== "addEventListener" || event === undefined || !viewEvents.test(event)) return
        const options = node.arguments[2]
        // `on` hears an element that the view draws, as the event bubbles, and never passively.
        const beyondOn =
          isOutside(owner) || isOn(options, "capture") || (isOn(options, "passive") && holdsScroll.test(event))
        if (!beyondOn) context.report({ node, messageId: "listen", data: { event } })
        else if (!hasSignal(options)) context.report({ node, messageId: "lasting", data: { event } })
      },
      AssignmentExpression(node) {
        const name = property(node.left)
        if (name === undefined || node.left.type !== "MemberExpression") return
        if (written.has(name)) context.report({ node, messageId: "write", data: { name } })
        else if (property(node.left.object) === "style") context.report({ node, messageId: "style" })
        else if (property(node.left.object) === "dataset")
          context.report({ node, messageId: "write", data: { name: "dataset." + name } })
      },
    }
  },
}

/**
 * The lint rules that keep an application on `@adeptus/ui`: `adeptus-dom/no-raw-control` refuses a
 * native control the package covers, and `adeptus-dom/no-imperative-dom` refuses building,
 * querying, rewriting or wiring the DOM by hand. Name this module in `lint.jsPlugins` of
 * `vite.config.ts` and turn the rules on for `src/**`.
 *
 * @since 0.8.0
 * @category Lint
 */
const plugin: Plugin = {
  meta: { name: "adeptus-dom" },
  rules: { "no-raw-control": noRawControl, "no-imperative-dom": noImperativeDom },
}

export default plugin
