// @vitest-environment happy-dom
// data-router-history="replace" works on links, forms, and remote submitters linked via form="id".
import { expect, it } from "vitest"
import { sourceReplaces } from "../../src/navigation/browser/Envelope"

const fakeEvent = (sourceElement: Element | null) => ({ sourceElement }) as unknown as NavigateEvent

it("sourceReplaces resolves data-router-history on links, forms, and remote form='id' submitters", () => {
  const host = document.createElement("div")
  host.innerHTML = `
    <a id="link-replace" href="/?a=1" data-router-history="replace">Replace</a>
    <a id="link-normal" href="/?a=2">Normal</a>
    <form id="filters" method="get" data-router-history="replace">
      <button id="inside-btn" type="submit">Apply</button>
    </form>
    <div class="toolbar-elsewhere">
      <button id="remote-btn" type="submit" form="filters">Apply from outside</button>
      <button id="remote-override" type="submit" form="filters" data-router-history="push">Push override</button>
    </div>
    <form id="plain-form" method="get">
      <button id="plain-btn" type="submit">Plain</button>
    </form>
  `
  document.body.append(host)

  expect(sourceReplaces(fakeEvent(host.querySelector("#link-replace")))).toBe(true)
  expect(sourceReplaces(fakeEvent(host.querySelector("#link-normal")))).toBe(false)
  expect(sourceReplaces(fakeEvent(host.querySelector("#filters")))).toBe(true)
  expect(sourceReplaces(fakeEvent(host.querySelector("#inside-btn")))).toBe(true)
  // Remote submitter outside <form> linked via form="filters" inherits data-router-history="replace"
  expect(sourceReplaces(fakeEvent(host.querySelector("#remote-btn")))).toBe(true)
  // Explicit attribute on submitter overrides form's data-router-history
  expect(sourceReplaces(fakeEvent(host.querySelector("#remote-override")))).toBe(false)
  expect(sourceReplaces(fakeEvent(host.querySelector("#plain-btn")))).toBe(false)
  expect(sourceReplaces(fakeEvent(null))).toBe(false)

  host.remove()
})
