// An application draws its controls with @adeptus/ui and describes its DOM in the view:
// the lint rules that refuse raw controls and DOM driven by hand.
import { describe, it } from "vitest"
import { RuleTester } from "vite-plus/lint/plugins-dev"
import plugin from "../src/lint"

RuleTester.describe = describe
RuleTester.it = it

const rule = (name: string) => {
  const found = plugin.rules[name]
  if (found === undefined) throw new Error(`no rule ${name}`)
  return found
}

new RuleTester().run("no-raw-control", rule("no-raw-control"), {
  valid: [
    // Structure, links and forms have no control.
    `ui.el("form", { method: "post" }, ui.el("a", { href: "/" }, "Home"))`,
    // A hidden input carries a value, not an interaction.
    `ui.el("input", { type: "hidden", name: "id", value: id })`,
    `Button.Root(ui, submit, { attrs: intent }, "Save")`,
    // Another function named el with a computed tag is not a view call to judge.
    `ui.el(tag, {})`,
  ],
  invalid: [
    { code: `ui.el("button", { type: "submit" }, "Save")`, errors: [{ messageId: "raw" }] },
    { code: `el("select", { name: "sort" })`, errors: [{ messageId: "raw" }] },
    { code: `ui.el("textarea", { name: "body" })`, errors: [{ messageId: "raw" }] },
    { code: `ui.el("dialog", {}, body)`, errors: [{ messageId: "raw" }] },
    // Without a literal type the input is visible: a spread cannot prove it hidden.
    { code: `ui.el("input", { ...field.control })`, errors: [{ messageId: "raw" }] },
    {
      code: `ui.el("input", { type: "checkbox" })`,
      errors: [{ messageId: "raw", data: { control: "Checkbox from @adeptus/ui/checkbox", tag: "input" } }],
    },
  ],
})

new RuleTester().run("no-imperative-dom", rule("no-imperative-dom"), {
  valid: [
    // Not the DOM: these share names with element methods.
    `body.append("title", value)`,
    `params.append("q", query)`,
    `signal.addEventListener("abort", stop, { once: true })`,
    `source.addEventListener("Progress", receive)`,
    // Reading an element a ref was given is not driving it.
    `node.focus()`,
    `const width = node.getBoundingClientRect().width`,
    `ui.el("p", { class: open ? "open" : "closed", on: { click: toggle } })`,
    // No view draws these, so `on` cannot hear them. The ref's signal ends them.
    `window.addEventListener("popstate", back, { signal })`,
    `document.addEventListener("keydown", keys, { signal: signal })`,
    `element.ownerDocument.addEventListener("focusin", remember, { signal })`,
    {
      code: `element.ownerDocument.defaultView!.addEventListener("hashchange", follow, { signal })`,
      languageOptions: { parserOptions: { lang: "ts" } },
    },
    `window.visualViewport?.addEventListener("scroll", fit, { passive: true, signal })`,
    // `on` neither captures nor is passive.
    `element.addEventListener("toggle", folded, { capture: true, signal })`,
    `element.addEventListener("wheel", moved, { passive: true, signal })`,
    `window.document.addEventListener("keydown", keys, { ...options, signal })`,
    {
      code: `element.addEventListener("click", first, { capture: true, signal } as const)`,
      languageOptions: { parserOptions: { lang: "ts" } },
    },
  ],
  invalid: [
    { code: `document.querySelector("#view")`, errors: [{ messageId: "call" }] },
    { code: `const p = document.createElement("p")`, errors: [{ messageId: "call" }] },
    { code: `link.setAttribute("aria-busy", "true")`, errors: [{ messageId: "call" }] },
    { code: `list.replaceChildren(...items)`, errors: [{ messageId: "call" }] },
    { code: `node.textContent = label`, errors: [{ messageId: "write" }] },
    { code: `node.innerHTML = html`, errors: [{ messageId: "write" }] },
    { code: `link.dataset.linkState = state._tag`, errors: [{ messageId: "write" }] },
    { code: `node.classList.toggle("open", open)`, errors: [{ messageId: "classList" }] },
    { code: `node.style.transform = "scale(1)"`, errors: [{ messageId: "style" }] },
    { code: `node.style.setProperty("--x", x)`, errors: [{ messageId: "style" }] },
    { code: `button.addEventListener("click", open)`, errors: [{ messageId: "listen" }] },
    { code: `floor.addEventListener("pointerdown", grab, abort)`, errors: [{ messageId: "listen" }] },
    { code: `button.addEventListener("click", open, { signal })`, errors: [{ messageId: "listen" }] },
    // Passive changes nothing for an event that scrolling does not wait for.
    { code: `button.addEventListener("click", open, { passive: true, signal })`, errors: [{ messageId: "listen" }] },
    { code: `node.addEventListener("click", open, { capture: false, signal })`, errors: [{ messageId: "listen" }] },
    // Nothing ends these when the element goes.
    { code: `window.addEventListener("scroll", spy, { passive: true })`, errors: [{ messageId: "lasting" }] },
    { code: `document.addEventListener("click", close)`, errors: [{ messageId: "lasting" }] },
    { code: `node.addEventListener("click", first, { capture: true })`, errors: [{ messageId: "lasting" }] },
    { code: `window.addEventListener("scroll", spy, { signal: undefined })`, errors: [{ messageId: "lasting" }] },
    { code: `window.addEventListener("scroll", spy, { signal: null })`, errors: [{ messageId: "lasting" }] },
    // A spread may set again what comes before it.
    { code: `window.addEventListener("scroll", spy, { signal, ...options })`, errors: [{ messageId: "lasting" }] },
    {
      code: `node.addEventListener("click", first, { capture: true, signal, ...options })`,
      errors: [{ messageId: "listen" }],
    },
    // An element that an object calls `window`.
    { code: `refs.window.addEventListener("click", open, { signal })`, errors: [{ messageId: "listen" }] },
  ],
})
