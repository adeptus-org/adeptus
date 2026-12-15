import { Window } from "happy-dom"

// Parse only: these fixtures exercise the legacy DOM adapter and inspect HTTP bodies.
const window = new Window({
  settings: {
    disableCSSFileLoading: true,
    disableJavaScriptFileLoading: true,
    disableIframePageLoading: true,
  },
})
const parser = new window.DOMParser()

export function parseHTML(html: string): { document: Document } {
  return { document: parser.parseFromString(html, "text/html") as unknown as Document }
}

export function payloadText(html: string): string {
  const script = parseHTML(html).document.querySelector('script#router-state[type="application/json"]')
  if (!script) throw new Error("Missing router payload")
  return script.textContent ?? ""
}
