// @vitest-environment happy-dom
// Sending a form again: with the button that sent it, or the form itself, and only
// while it is in a document. Told by what the element is, not by a class of the
// global scope: an element of another document (a frame's, a server's) is none of them.
import { parseHTML } from "./support/html"
import { describe, expect, it, vi } from "vitest"
import { resubmit } from "../src/router/web"

const page = (html: string) => {
  document.body.innerHTML = html
  const form = document.querySelector("form")!
  const sent = vi.fn()
  form.requestSubmit = sent
  return { form, sent }
}

describe("sending a form again", () => {
  it("sends the form itself when nothing submitted it", () => {
    const { form, sent } = page("<form></form>")
    expect(resubmit(form)).toBe(true)
    expect(sent).toHaveBeenCalledWith()
  })

  it("sends the form with the button that sent it", () => {
    const { sent } = page(`<form><button name="intent" value="save"></button><input type="submit"></form>`)
    const button = document.querySelector("button")!
    const input = document.querySelector("input")!
    expect(resubmit(button)).toBe(true)
    expect(sent).toHaveBeenLastCalledWith(button)
    expect(resubmit(input)).toBe(true)
    expect(sent).toHaveBeenLastCalledWith(input)
  })

  it("sends nothing for what is no longer in the document, is in no form, or sends none", () => {
    const { form, sent } = page(`<form><button></button><p></p></form><button id="alone"></button>`)
    const button = form.querySelector("button")!
    const paragraph = form.querySelector("p")!
    expect(resubmit(document.querySelector("#alone")!)).toBe(false)
    expect(resubmit(paragraph)).toBe(false)
    form.remove()
    expect(resubmit(form)).toBe(false)
    expect(resubmit(button)).toBe(false)
    expect(sent).not.toHaveBeenCalled()
  })

  it("sends a form of another document, whose classes are not the global ones", () => {
    const other = parseHTML("<html><body><form></form></body></html>").document
    const form = other.querySelector("form")!
    expect(form.ownerDocument).not.toBe(document)
    // The test DOM shares element classes between windows. Give this realm a distinct form class.
    vi.stubGlobal("HTMLFormElement", class LocalForm {})
    const sent = vi.fn()
    form.requestSubmit = sent
    try {
      expect(form instanceof HTMLFormElement).toBe(false)
      expect(resubmit(form)).toBe(true)
      expect(sent).toHaveBeenCalledWith()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
