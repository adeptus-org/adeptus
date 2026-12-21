// An application draws its controls with @adeptus/ui and describes its DOM in the view
// (AGENTS.md, "Writing code here"): the lint rules that refuse raw controls and DOM driven by hand.
import { describe, it } from "vitest"
import { RuleTester } from "vite-plus/lint/plugins-dev"
import plugin from "../../../../scripts/lint/dom.mjs"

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
    { code: `window.addEventListener("scroll", spy, { passive: true })`, errors: [{ messageId: "listen" }] },
  ],
})
