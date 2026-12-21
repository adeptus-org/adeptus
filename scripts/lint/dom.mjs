// Lint rules for application views (AGENTS.md, "Writing code here"): a control is drawn with
// its @adeptus/ui part, and the DOM is described by the view, never built, queried or wired
// by hand. The framework's own packages touch the DOM to implement this; applications do not.
import { definePlugin, defineRule } from "vite-plus/lint/plugins"

const literal = (node) => (node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined)

const nameOf = (node) =>
  node.type === "Identifier" ? node.name : node.type === "Literal" ? String(node.value) : undefined

/** The @adeptus/ui control for each `<input type>`; any other type is an `Input`. */
const inputs = {
  checkbox: "Checkbox from @adeptus/ui/checkbox",
  radio: "Radio from @adeptus/ui/radio",
  range: "Slider from @adeptus/ui/slider",
  number: "NumberInput from @adeptus/ui/number-input",
  password: "PasswordInput from @adeptus/ui/password-input",
  file: "FileInput from @adeptus/ui/file-input",
  date: "DateInput from @adeptus/ui/date-input",
  time: "TimeInput from @adeptus/ui/time-input",
  color: "ColorPicker from @adeptus/ui/color-picker",
  submit: "Button from @adeptus/ui/button",
  button: "Button from @adeptus/ui/button",
  reset: "Button from @adeptus/ui/button",
}

const controls = {
  button: "Button from @adeptus/ui/button",
  select: "Select from @adeptus/ui/select",
  textarea: "Textarea from @adeptus/ui/input",
  dialog: "Dialog from @adeptus/ui/dialog",
  details: "Collapsible from @adeptus/ui/collapsible",
  progress: "Progress from @adeptus/ui/progress",
  meter: "Meter from @adeptus/ui/meter",
}

/** The literal `type` of an input's attributes, or undefined when it is missing or computed. */
const inputType = (attrs) => {
  if (attrs?.type !== "ObjectExpression") return undefined
  const type = attrs.properties.find(
    (property) => property.type === "Property" && !property.computed && nameOf(property.key) === "type",
  )
  return type ? literal(type.value) : undefined
}

const isEl = (callee) =>
  (callee.type === "Identifier" && callee.name === "el") ||
  (callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "el")

const noRawControl = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow drawing a native control that @adeptus/ui covers." },
    messages: { raw: 'Draw this control with {{control}}, not el("{{tag}}"). @adeptus/ui owns its behavior.' },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isEl(node.callee)) return
        const tag = literal(node.arguments[0])
        if (tag === "input") {
          const type = inputType(node.arguments[1])
          if (type === "hidden") return
          const control = inputs[type] ?? "Input from @adeptus/ui/input"
          context.report({ node, messageId: "raw", data: { control, tag } })
          return
        }
        if (tag !== undefined && Object.hasOwn(controls, tag))
          context.report({ node, messageId: "raw", data: { control: controls[tag], tag } })
      },
    }
  },
})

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

const property = (node) =>
  node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
    ? node.property.name
    : undefined

const noImperativeDom = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow building, querying, rewriting or wiring the DOM by hand in an application." },
    messages: {
      call: "`{{name}}` drives the DOM by hand. Describe the element in the view with ui.el or an @adeptus/ui part.",
      write: "Writing `{{name}}` rewrites an element the view draws. Draw the value from state instead.",
      classList: "Toggling classes by hand fights the view. Derive `class` from state in ui.el.",
      style: "Setting styles by hand fights the view. Derive `style` or a data attribute from state.",
      listen: 'Hear "{{event}}" through `on` in ui.el or the @adeptus/ui control\'s callbacks, not addEventListener.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = property(node.callee)
        if (name === undefined) return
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
        if (name === "addEventListener" && event !== undefined && viewEvents.test(event))
          context.report({ node, messageId: "listen", data: { event } })
      },
      AssignmentExpression(node) {
        const name = property(node.left)
        if (name === undefined) return
        if (written.has(name)) context.report({ node, messageId: "write", data: { name } })
        else if (property(node.left.object) === "style") context.report({ node, messageId: "style" })
        else if (property(node.left.object) === "dataset")
          context.report({ node, messageId: "write", data: { name: "dataset." + name } })
      },
    }
  },
})

export default definePlugin({
  meta: { name: "adeptus-dom" },
  rules: { "no-raw-control": noRawControl, "no-imperative-dom": noImperativeDom },
})
